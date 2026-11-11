import React, { useCallback, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Provider, createStore } from 'jotai';
import * as Y from 'yjs';
import * as encoding from 'lib0/encoding';
import * as decoding from 'lib0/decoding';
import * as sync from 'y-protocols/sync';
import { writeAuthenticated, writePermissionDenied } from '@hocuspocus/common';
import { MessageType } from '@hocuspocus/provider';
import { createBindingV2__EXPERIMENTAL, syncLexicalUpdateToYjsV2__EXPERIMENTAL } from '@lexical/yjs';
import { $createParagraphNode, $createTextNode, $getRoot, createEditor } from 'lexical';
import { useYjsProvider } from '../../src/hooks/useYjsProvider.js';
import { useGraphYjsBinding } from '../../src/hooks/useGraphYjsBinding.js';
import { runUserMutation } from '../../src/collaboration/collaborationSession.js';
import { createEntityRecord, readGraphRecord, replaceGraphType } from '../../src/yjs/graphRecords.js';
import schema from '../fixtures/musicSchema.json';

const room = 'kb-music';
const firstId = '2d6c7c1d-3fd4-4d65-87ec-c3cf11021270';
const secondId = '8e7b41f6-20e6-4053-8655-f9fe96b21270';
const aliceId = '1f50f919-6ef8-4673-b20e-21b92e311271';
const bobId = 'b737b10e-cb07-43ef-9a32-a644f1cb1272';
function credential(userId, teamId, issuedAt) {
  const claims = {
    sub: userId, email: userId === aliceId ? 'alice@example.com' : 'bob@example.com',
    name: userId === aliceId ? 'Alice Vermeer' : 'Bob Jansen', is_admin: false,
    token_type: 'kb', kb_slug: 'music', schema_name: 'music', team_id: teamId,
    is_admin_context: false, iat: issuedAt, exp: 2_000_000_000,
  };
  return `eyJhbGciOiJIUzI1NiJ9.${btoa(JSON.stringify(claims)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')}.signature`;
}
const initialToken = credential(aliceId, 'e11cd96d-ff85-4f74-b849-e94667021270', 1_792_000_000);
const renewedToken = credential(aliceId, '9f6d82ee-5b25-4d39-9a64-72825a921270', 1_792_000_060);
const differentAccountToken = credential(bobId, 'e11cd96d-ff85-4f74-b849-e94667021270', 1_792_000_060);
const credentials = new Map([initialToken, renewedToken, differentAccountToken].map((value) => [value, JSON.parse(atob(value.split('.')[1].replaceAll('-', '+').replaceAll('_', '/')))]));
const NativeWebSocket = globalThis.WebSocket;
const peer = new Y.Doc();
peer.transact(() => {
  peer.getMap('entities').set(firstId, createEntityRecord({
    concept_uuid: firstId, type_name: 'musician', label: 'Miles Davis', description: 'Trumpeter.',
    birth_year: 1926, position_x: 12, position_y: 34,
  }, schema));
  peer.getMap('entities').set(secondId, createEntityRecord({
    concept_uuid: secondId, type_name: 'musician', label: 'Nina Simone', description: 'Pianist.',
    birth_year: 1933, position_x: 100, position_y: 134,
  }, schema));
  peer.getArray('entityIds').push([firstId, secondId]);
});

function base64(bytes) {
  return btoa(Array.from(bytes, (byte) => String.fromCharCode(byte)).join(''));
}
function binary(value) {
  return Uint8Array.from(atob(value), (character) => character.charCodeAt(0));
}
function peerValue() {
  return readGraphRecord(peer.getMap('entities').get(firstId));
}
function position(value) { return { x: value.position_x, y: value.position_y }; }

const wire = {
  frames: [], transitions: [], sockets: [], origins: [], errors: [],
  dropUpdates: false, holdAcceptance: false, confirmSettled: false, confirmations: [],
  offline: false, offlineSocket: null, wikiOrigins: [],
  baseline: base64(Y.encodeStateAsUpdate(peer)),
};
let latest;
let binding;
let bindingOrigin;
let observedDocument;
let savedDocument;
let staleScope;
let setCredential;
let previousCredentialProvider;
let wikiEditor;
let removeWikiListener;
let labelInput;
let labelInputOriginal;

function frame(type, write) {
  const encoder = encoding.createEncoder();
  encoding.writeVarString(encoder, room);
  encoding.writeVarUint(encoder, type);
  write?.(encoder);
  return encoding.toUint8Array(encoder);
}
function applyPeerUpdate(update, source, commandId = null) {
  const before = peerValue();
  Y.applyUpdate(peer, update, 'socket-peer');
  const after = peerValue();
  if (before.position_x !== after.position_x || before.position_y !== after.position_y || before.label !== after.label) {
    wire.transitions.push({ source, command_id: commandId, before: position(before), after: position(after), label: after.label });
  }
}

class WireSocket extends EventTarget {
  static CONNECTING = 0;
  static OPEN = 1;
  static CLOSING = 2;
  static CLOSED = 3;
  constructor(url) {
    super();
    this.url = url;
    this.readyState = 0;
    this.binaryType = 'arraybuffer';
    this.id = wire.sockets.length;
    this.authenticated = false;
    this.beforeAuth = [];
    wire.sockets.push(this);
    queueMicrotask(() => this.open());
  }
  open() {
    if (this.readyState !== 0 || wire.offline) return;
    this.readyState = 1;
    this.dispatchEvent(new Event('open'));
  }
  receive(bytes) {
    return new Promise((resolve) => queueMicrotask(() => {
      if (this.readyState === 1) {
        this.dispatchEvent(new MessageEvent('message', {
          data: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
        }));
      }
      resolve();
    }));
  }
  stateless(payload) {
    return this.receive(frame(MessageType.Stateless, (encoder) => encoding.writeVarString(encoder, JSON.stringify(payload))));
  }
  send(data) {
    const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
    try {
      if (bytes.length === 1) return;
      const decoder = decoding.createDecoder(bytes);
      const address = decoding.readVarString(decoder);
      if (address !== room) throw new Error('Unexpected document address');
      const type = decoding.readVarUint(decoder);
      if (type === MessageType.Auth) {
        const subtype = decoding.readVarUint(decoder);
        const claims = credentials.get(decoding.readVarString(decoder));
        if (subtype !== 0 || !claims) throw new Error('Unexpected authentication input');
        wire.frames.push({ socket: this.id, kind: 'auth', user_id: claims.sub });
        this.authenticated = true;
        void this.receive(frame(MessageType.Auth, (encoder) => writeAuthenticated(encoder, 'read-write')));
        const queued = this.beforeAuth.splice(0);
        for (const pending of queued) this.send(pending);
        return;
      }
      if (!this.authenticated) { this.beforeAuth.push(bytes.slice()); return; }
      if (type === MessageType.Sync) {
        const subtype = decoding.readVarUint(decoder);
        const payload = decoding.readVarUint8Array(decoder);
        wire.frames.push({ socket: this.id, kind: 'sync', subtype,
          ...(subtype !== sync.messageYjsSyncStep1 ? { update: base64(payload) } : {}),
        });
        if (subtype === sync.messageYjsSyncStep1) {
          // Match the real server: request the client's missing values before
          // delivering Step2. A late command replay would otherwise be coalesced.
          void this.receive(frame(MessageType.Sync, (encoder) => sync.writeSyncStep1(encoder, peer)));
          void this.receive(frame(MessageType.Sync, (encoder) => sync.writeSyncStep2(encoder, peer, payload)));
        } else {
          if (wire.dropUpdates) return;
          applyPeerUpdate(payload, 'sync');
          void this.receive(frame(MessageType.SyncStatus, (encoder) => encoding.writeVarInt(encoder, 1)));
        }
      } else if (type === MessageType.Stateless) {
        const payload = JSON.parse(decoding.readVarString(decoder));
        if (payload.type === 'changes-command') {
          wire.frames.push({ socket: this.id, kind: 'command', payload });
          if (!wire.dropUpdates) applyPeerUpdate(binary(payload.update), 'command', payload.command_id);
        } else if (payload.type === 'changes-label-input') {
          wire.frames.push({ socket: this.id, kind: 'label-input', payload });
          if (payload.update && !wire.dropUpdates) applyPeerUpdate(binary(payload.update), 'label-input', payload.command_id);
        } else if (payload.type === 'accept' || payload.type === 'projection-status') {
          wire.frames.push({ socket: this.id, kind: payload.type, request_id: payload.request_id });
          if (!wire.holdAcceptance) void this.stateless({
            type: payload.type === 'accept' ? 'acceptance' : 'projection-status',
            request_id: payload.request_id, room_generation: payload.room_generation, status: 'ok',
            kb_id: '08c99e60-4aa7-411a-b362-7e3fdfb71270', data_epoch: 'a6de67fd-5692-4459-8941-76a76a021270',
            accepted_sequence: 0, applied_sequence: 0, batch_id: null, accepted_at: null,
          });
        }
      }
    } catch (error) {
      wire.errors.push(error.message);
    }
  }
  close(code = 1000, reason = '') {
    if (this.readyState === 3) return;
    this.readyState = 3;
    queueMicrotask(() => this.dispatchEvent(new CloseEvent('close', { code, reason, wasClean: code === 1000 })));
  }
}
globalThis.WebSocket = WireSocket;

function Bridge() {
  const [token, setToken] = useState(initialToken);
  setCredential = setToken;
  const value = useYjsProvider({ teamSlug: 'music', token });
  const guard = useCallback((mutation, options) => runUserMutation(value.collaborationSession, mutation, {
    ...options, identityMatches: value.readyForIdentity,
  }), [value.collaborationSession, value.readyForIdentity]);
  const graph = useGraphYjsBinding(value.ydoc, guard, schema);
  latest = value;
  binding = graph;
  return null;
}
const root = createRoot(document.getElementById('root'));
const store = createStore();
root.render(React.createElement(Provider, { store }, React.createElement(Bridge)));

window.commandWire = {
  errors: () => [...wire.errors],
  ready: () => Boolean(latest?.readyForIdentity && latest?.isSynced && latest?.persistenceState === 'accepted'),
  prepare() {
    savedDocument = latest.ydoc;
    wikiEditor = createEditor({ namespace: 'command-wire-wiki', onError: (error) => { throw error; } });
    bindingOrigin = createBindingV2__EXPERIMENTAL(wikiEditor, `wiki-root-${firstId}`, savedDocument,
      new Map([[`wiki-root-${firstId}`, savedDocument]]), { rootName: `wiki-root-${firstId}` });
    removeWikiListener = wikiEditor.registerUpdateListener(({ prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags }) => {
      syncLexicalUpdateToYjsV2__EXPERIMENTAL(bindingOrigin, latest.provider, prevEditorState, editorState, dirtyElements, dirtyLeaves, normalizedNodes, tags);
    });
    observedDocument = savedDocument;
    observedDocument.on('update', (_update, origin, _document, transaction) => {
      wire.origins.push(origin === bindingOrigin);
      if (transaction.changedParentTypes.has(bindingOrigin.root)) wire.wikiOrigins.push(origin === bindingOrigin);
    });
    wire.frames.length = 0;
    wire.transitions.length = 0;
    wire.origins.length = 0;
    wire.wikiOrigins.length = 0;
    wire.holdAcceptance = true;
  },
  goOffline() {
    wire.offline = true;
    wire.offlineSocket = wire.sockets.at(-1).id;
    wire.sockets.at(-1).close(1006, 'Connection Timeout');
  },
  offlineGrace: () => Boolean(latest?.readyForIdentity && latest.editingState === 'grace' && !latest.isSynced
    && latest.provider?.configuration?.websocketProvider?.status !== 'connected'),
  writeWiki(text) {
    return runUserMutation(latest.collaborationSession, () => {
      latest.ydoc.transact(() => latest.ydoc.getMap('wikis').set(firstId, 'registered'), 'wiki:register');
      wikiEditor.update(() => {
        $getRoot().clear().append($createParagraphNode().append($createTextNode(text)));
      }, { discrete: true });
    }, { identityMatches: latest.readyForIdentity });
  },
  restoreNetwork() {
    wire.offline = false;
    for (const socket of wire.sockets) socket.open();
  },
  restored: () => Boolean(latest?.readyForIdentity && latest.isSynced
    && wire.sockets.at(-1).id !== wire.offlineSocket && wire.sockets.at(-1).readyState === 1),
  startLabelInput() {
    labelInputOriginal = readGraphRecord(latest.ydoc.getMap('entities').get(firstId)).label;
    labelInput = binding.startLabelInput({ objectKind: 'concept', objectId: firstId, property: 'label' });
    return Boolean(labelInput);
  },
  updateLabelInput(label) {
    let accepted;
    latest.ydoc.transact(() => {
      accepted = binding.updateEntityField(firstId, 'label', label, { labelInput });
    }, bindingOrigin);
    return accepted;
  },
  commitLabelInput: () => binding.commitLabelInput(labelInput),
  cancelLabelInput() {
    let accepted;
    latest.ydoc.transact(() => {
      accepted = binding.cancelLabelInput(labelInput, () => (
        binding.updateEntityField(firstId, 'label', labelInputOriginal, { labelInput })
      ));
    }, bindingOrigin);
    return accepted;
  },
  returnLabelWithoutInput() {
    let accepted;
    latest.ydoc.transact(() => {
      accepted = binding.updateEntityField(firstId, 'label', labelInputOriginal);
    }, bindingOrigin);
    return accepted;
  },
  async deleteRemoteLabelTarget() {
    const vector = Y.encodeStateVector(peer);
    peer.getMap('entities').delete(firstId);
    await wire.sockets.at(-1).receive(frame(MessageType.Sync, (encoder) => {
      encoding.writeVarUint(encoder, sync.messageYjsUpdate);
      encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(peer, vector));
    }));
  },
  allowAcceptance(value) { wire.holdAcceptance = !value; },
  wrongLabelInputWrites() {
    return {
      property: binding.updateEntityField(firstId, 'description', 'Wrong property', { labelInput }),
      target: binding.updateEntityField(secondId, 'label', 'Wrong target', { labelInput }),
    };
  },
  move(x) {
    let accepted;
    latest.ydoc.transact(() => {
      accepted = binding.syncAllPositions([
        { id: secondId, position: { x: 100, y: 134 } },
        { id: firstId, position: { x, y: 34 } },
      ]);
    }, bindingOrigin);
    return accepted;
  },
  bulk(positions, kind = 'move') {
    let accepted;
    latest.ydoc.transact(() => {
      accepted = binding.syncAllPositions(positions, { kind });
    }, bindingOrigin);
    return accepted;
  },
  snapshot() {
    return {
      baseline: wire.baseline, frames: structuredClone(wire.frames), transitions: structuredClone(wire.transitions),
      origins: [...wire.origins], errors: [...wire.errors], first: peerValue(),
      second: readGraphRecord(peer.getMap('entities').get(secondId)),
      local: latest.ydoc ? readGraphRecord(latest.ydoc.getMap('entities').get(firstId)) : null,
      editing: latest.editingState, errorKind: latest.errorKind, persistence: latest.persistenceState,
      ready: latest.readyForIdentity && latest.isSynced, sameDocument: latest.ydoc === savedDocument,
      outgoing: savedDocument ? readGraphRecord(savedDocument.getMap('entities').get(firstId)) : null,
      socket: wire.sockets.at(-1).id, confirmSettled: wire.confirmSettled, confirmations: [...wire.confirmations],
      localWiki: wikiEditor?.getEditorState().read(() => $getRoot().getTextContent()) ?? '',
      peerWiki: peer.getXmlElement(`wiki-root-${firstId}`).toString(), wikiOrigins: [...wire.wikiOrigins],
    };
  },
  dropUpdates(value) { wire.dropUpdates = value; },
  async reconnect() {
    const previous = latest.provider;
    wire.sockets.at(-1).close(1006, 'Connection Timeout');
    await new Promise((resolve) => queueMicrotask(resolve));
    latest.reconnect();
    window.previousWireProvider = previous;
  },
  reconnected: () => Boolean(latest?.readyForIdentity && latest?.isSynced && latest.provider !== window.previousWireProvider),
  replaceCredential(kind) {
    previousCredentialProvider = latest.provider;
    setCredential(kind === 'same-account' ? renewedToken : differentAccountToken);
  },
  credentialReplaced: () => Boolean(latest?.readyForIdentity && latest?.isSynced && latest.provider !== previousCredentialProvider),
  credentialTransportReplaced: () => Boolean(latest?.provider && latest.provider !== previousCredentialProvider),
  askToSave() {
    wire.confirmSettled = false;
    latest.confirmPendingChanges().then((confirmed) => {
      wire.confirmSettled = true;
      wire.confirmations.push(confirmed);
    });
  },
  async processed() {
    const socket = wire.sockets.at(-1);
    const inputs = wire.frames.filter((entry) => entry.socket === socket.id && ['command', 'label-input'].includes(entry.kind));
    await Promise.all(inputs.map(({ kind, payload }) => socket.stateless({
      type: kind === 'command' ? 'changes-command-result' : 'changes-label-input-result',
      request_id: payload.request_id, room_generation: payload.room_generation,
      ...(kind === 'command' ? { command_id: payload.command_id } : { label_input_id: payload.label_input_id }), status: 'ok',
    })));
  },
  async replaceRemoteType() {
    staleScope = binding.getEntityTypedScope(firstId);
    const vector = Y.encodeStateVector(peer);
    peer.transact(() => {
      replaceGraphType(peer.getMap('entities').get(firstId), 'band', schema, { formed_year: 1980 });
      replaceGraphType(peer.getMap('entities').get(firstId), 'musician', schema, { birth_year: 1926 });
    }, 'remote-type-command');
    await wire.sockets.at(-1).receive(frame(MessageType.Sync, (encoder) => {
      encoding.writeVarUint(encoder, sync.messageYjsUpdate);
      encoding.writeVarUint8Array(encoder, Y.encodeStateAsUpdate(peer, vector));
    }));
  },
  remoteTypeReady: () => binding.getEntityTypedScope(firstId) !== staleScope
    && readGraphRecord(latest.ydoc.getMap('entities').get(firstId)).type_name === 'musician',
  refusedOperations() {
    return {
      stale: binding.updateEntityField(firstId, 'birth_year', 1959, { expectedTypedScope: staleScope }),
      missing: binding.updateEntityPosition('missing-concept', { x: 99, y: 88 }),
      noop: binding.updateEntityPosition(firstId, { x: 12, y: 34 }),
    };
  },
  async blockEditing() {
    await wire.sockets.at(-1).receive(frame(MessageType.Auth, (encoder) => writePermissionDenied(encoder, 'ACTIVITY_FORMAT_MISMATCH')));
  },
  blocked: () => latest.editingState === 'blocked' && latest.errorKind === 'activity-format-mismatch',
  refusedBlockedMove: () => binding.updateEntityPosition(firstId, { x: 99, y: 88 }),
  dispose() {
    removeWikiListener?.();
    root.unmount();
    peer.destroy();
    globalThis.WebSocket = NativeWebSocket;
  },
};
