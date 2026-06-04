/**
 * Central command registry.
 *
 * All commands are registered here declaratively at app startup, enabling:
 * - Consistent invocation from any trigger source via execute(id, ctx, args)
 * - Discoverability and iteration (for future palette UIs)
 * - A single place to look up what actions the app supports
 *
 * @module commands/registry
 */

/** @typedef {import('./types').Command} Command */
/** @typedef {import('./types').CommandCategory} CommandCategory */
/** @typedef {import('./types').CommandContext} CommandContext */
/** @typedef {import('./types').CommandExecutionResult} CommandExecutionResult */

const isDevelopment = import.meta.env?.DEV ?? false;

function createExecutionResult(id, status, extra = {}) {
  return {
    commandId: id,
    status,
    ok: status === 'executed',
    ...extra,
  };
}

class CommandRegistry {
  constructor() {
    /** @type {Map<string, Command>} */
    this._commands = new Map();
  }

  /**
   * Register a command. Throws if the ID is already taken (catches copy-paste bugs).
   * @param {Command} command
   */
  register(command) {
    if (this._commands.has(command.id)) {
      throw new Error(`Command "${command.id}" is already registered.`);
    }
    this._commands.set(command.id, command);
  }

  /**
   * Register multiple commands at once.
   * @param {Command[]} commands
   */
  registerAll(commands) {
    for (const cmd of commands) {
      this.register(cmd);
    }
  }

  /**
   * Replace an existing command definition, or insert it if missing.
   * Safe for repeated built-in registration during HMR/module re-evaluation.
   * @param {Command} command
   */
  replace(command) {
    this._commands.set(command.id, command);
  }

  /**
   * Replace multiple commands at once.
   * @param {Command[]} commands
   */
  replaceAll(commands) {
    for (const cmd of commands) {
      this.replace(cmd);
    }
  }

  /**
   * Look up a command by ID.
   * @param {string} id
   * @returns {Command | undefined}
   */
  get(id) {
    return this._commands.get(id);
  }

  /**
   * Check whether a command ID is registered.
   * @param {string} id
   * @returns {boolean}
   */
  has(id) {
    return this._commands.has(id);
  }

  /**
   * Execute a command by ID. Checks canExecute guard first.
   *
   * Returns an explicit execution result.
   *
   * @param {string} id
   * @param {CommandContext} ctx
   * @param {object} [args]
   * @returns {CommandExecutionResult}
   */
  execute(id, ctx, args) {
    const command = this._commands.get(id);
    if (!command) {
      const error = new Error(`Unknown command: "${id}"`);
      console.error('[CommandRegistry] Unknown command', { id, args, error });

      if (isDevelopment) {
        throw error;
      }

      return createExecutionResult(id, 'unknown-command', { error });
    }

    try {
      if (command.canExecute && !command.canExecute(ctx, args)) {
        return createExecutionResult(id, 'blocked');
      }

      command.execute(ctx, args);
      return createExecutionResult(id, 'executed');
    } catch (error) {
      console.error(`[CommandRegistry] "${id}" failed:`, error);

      if (isDevelopment) {
        throw error;
      }

      return createExecutionResult(id, 'failed', { error });
    }
  }

  /**
   * Iterate all registered commands (for future palette UI, help screen, etc.).
   * @returns {IterableIterator<Command>}
   */
  [Symbol.iterator]() {
    return this._commands.values();
  }

  /**
   * Get all commands in a specific category.
   * @param {CommandCategory} category
   * @returns {Command[]}
   */
  getByCategory(category) {
    return [...this._commands.values()].filter((cmd) => cmd.category === category);
  }

  /** Total number of registered commands. */
  get size() {
    return this._commands.size;
  }
}

/** Singleton instance used throughout the app. */
export const commandRegistry = new CommandRegistry();
