import { afterEach, expect, test } from 'vitest';
import { captureGraphPng } from '@/clipboard/graphClipboardImage';

let fixture;
afterEach(() => fixture?.remove());

function graph() {
  fixture = document.createElement('div');
  fixture.className = 'react-flow';
  fixture.style.cssText = 'position:fixed;left:-20000px;top:0;width:800px;height:600px';
  fixture.innerHTML = `
    <div class="react-flow__viewport" style="position:absolute;inset:0;transform-origin:0 0;transform:translate(100px,70px) scale(.5)">
      <svg style="position:absolute;overflow:visible;width:1px;height:1px">
        <defs><marker id="image-test-arrow" markerWidth="10" markerHeight="10" refX="10" refY="5" orient="auto"><path d="M0 0 L10 5 L0 10 Z" fill="black" /></marker></defs>
        <g class="react-flow__edge selected" data-id="a-b">
          <path class="react-flow__edge-path" d="M80 20 L100 -80 L200 120" style="fill:none;stroke:blue;stroke-width:3" marker-end="url(#image-test-arrow)" />
          <text class="react-flow__edge-text" x="110" y="-60" style="opacity:0;font-size:10px">Relation</text>
        </g>
      </svg>
      ${card('a', 0, 0, '#ff0000')}
      ${card('b', 200, 100, '#0000ff')}
      ${card('excluded', 110, 60, '#00ff00')}
    </div>`;
  document.body.append(fixture);
  return fixture;
}

function card(id, x, y, badge) {
  return `<div class="react-flow__node selected" data-id="${id}" style="position:absolute;transform:translate(${x}px,${y}px);width:80px;height:40px">
    <div role="group" style="opacity:.3;position:relative">
      <span class="react-flow__handle" style="position:absolute;inset:-10px;background:lime"></span>
      <div data-graph-card style="width:80px;height:40px;transform:scale(1.2);background:blue">
        <div style="height:8px;background:${badge}"></div>
      </div>
    </div>
  </div>`;
}

async function pixels(blob) {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement('canvas');
  canvas.width = bitmap.width;
  canvas.height = bitmap.height;
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return { canvas, context, at: (x, y) => [...context.getImageData(x, y, 1, 1).data] };
}

test('a frozen PNG includes offscreen selected cards and edge bounds, excludes other cards and removes selection/fading', async () => {
  const flow = graph();
  const before = flow.outerHTML;
  const image = captureGraphPng(flow, { nodeIds: ['a', 'b'], edgeIds: ['a-b'] });
  // A cut or collaborator can now change the live graph without altering the snapshot.
  flow.querySelector('[data-id="a"]').remove();
  const { canvas, context, at } = await pixels(await image);
  expect([canvas.width, canvas.height]).toEqual([656, 536]);
  // Export padding is 24 flow units; the relation extends to y=-80.
  expect(at(68, 216)).toEqual([255, 0, 0, 255]);
  expect(at(468, 416)).toEqual([0, 0, 255, 255]);
  expect(at(68, 248)).toEqual([247, 243, 237, 255]);
  expect(at(308, 348)).toEqual([255, 255, 255, 255]);
  const tip = context.getImageData(246, 46, 4, 4).data;
  expect([...tip].filter((_value, index) => index % 4 === 0).some((red) => red < 220)).toBe(true);
  expect(flow.querySelector('[data-id="b"]').outerHTML).toBe(
    new DOMParser().parseFromString(before, 'text/html').querySelector('[data-id="b"]').outerHTML,
  );
});

test('large selections scale to a bounded PNG without dropping the far card', async () => {
  const flow = graph();
  flow.querySelector('[data-id="b"]').style.transform = 'translate(100000px, 0px)';
  const { canvas, context } = await pixels(await captureGraphPng(flow, { nodeIds: ['a', 'b'], edgeIds: [] }));
  expect(canvas.width).toBeLessThanOrEqual(8192);
  expect(canvas.width * canvas.height).toBeLessThanOrEqual(16_000_000);
  // The distant blue badge is still at the right edge, not clipped out.
  const right = context.getImageData(canvas.width - 10, 0, 10, canvas.height).data;
  expect([...right].filter((_value, index) => index % 4 === 2).some((blue, index) => blue > 150 && right[index * 4] < 150)).toBe(true);
});

test.each(['light', 'dark'])('a %s theme card keeps its badge and a readable title in the PNG', async (theme) => {
  const flow = graph();
  flow.classList.add(theme);
  const style = document.createElement('style');
  style.textContent = `
    .react-flow { --image-test-badge: rgb(22 87 140); }
    .react-flow .image-test-badge { background-color: var(--image-test-badge); }
    .react-flow.dark [data-graph-title] { color: white; }
  `;
  flow.prepend(style);
  flow.querySelector('[data-id="a"] [data-graph-card]').innerHTML = `
    <div class="image-test-badge" style="height:8px"></div>
    <div data-graph-title style="font:16px sans-serif">Graph title</div>`;

  const { context, at } = await pixels(await captureGraphPng(flow, { nodeIds: ['a'], edgeIds: [] }));
  expect(at(60, 54)).toEqual([22, 87, 140, 255]);
  expect(at(190, 92)).toEqual([247, 243, 237, 255]);
  const title = context.getImageData(48, 64, 140, 36).data;
  expect(title.some((red, index) => index % 4 === 0 && red < 80)).toBe(true);
});
