#!/usr/bin/env node
import fs, { accessSync, chmodSync, constants, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import path, { basename, delimiter, dirname, isAbsolute, join, posix, relative, resolve, sep, win32 } from "node:path";
import { EventEmitter } from "node:events";
import childProcess, { execFile, execFileSync, spawnSync } from "node:child_process";
import process$1 from "node:process";
import { stripVTControlCharacters } from "node:util";
import { homedir } from "node:os";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { lstat, readFile, readdir, readlink, realpath, unlink, writeFile } from "node:fs/promises";
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/error.js
/**
* CommanderError class
*/
var CommanderError = class extends Error {
	/**
	* Constructs the CommanderError class
	* @param {number} exitCode suggested exit code which could be used with process.exit
	* @param {string} code an id string representing the error
	* @param {string} message human-readable description of the error
	*/
	constructor(exitCode, code, message) {
		super(message);
		Error.captureStackTrace(this, this.constructor);
		this.name = this.constructor.name;
		this.code = code;
		this.exitCode = exitCode;
		this.nestedError = void 0;
	}
};
/**
* InvalidArgumentError class
*/
var InvalidArgumentError = class extends CommanderError {
	/**
	* Constructs the InvalidArgumentError class
	* @param {string} [message] explanation of why argument is invalid
	*/
	constructor(message) {
		super(1, "commander.invalidArgument", message);
		Error.captureStackTrace(this, this.constructor);
		this.name = this.constructor.name;
	}
};
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/argument.js
var Argument = class {
	/**
	* Initialize a new command argument with the given name and description.
	* The default is that the argument is required, and you can explicitly
	* indicate this with <> around the name. Put [] around the name for an optional argument.
	*
	* @param {string} name
	* @param {string} [description]
	*/
	constructor(name, description) {
		this.description = description || "";
		this.variadic = false;
		this.parseArg = void 0;
		this.defaultValue = void 0;
		this.defaultValueDescription = void 0;
		this.argChoices = void 0;
		switch (name[0]) {
			case "<":
				this.required = true;
				this._name = name.slice(1, -1);
				break;
			case "[":
				this.required = false;
				this._name = name.slice(1, -1);
				break;
			default:
				this.required = true;
				this._name = name;
		}
		if (this._name.endsWith("...")) {
			this.variadic = true;
			this._name = this._name.slice(0, -3);
		}
	}
	/**
	* Return argument name.
	*
	* @return {string}
	*/
	name() {
		return this._name;
	}
	/**
	* @package
	*/
	_collectValue(value, previous) {
		if (previous === this.defaultValue || !Array.isArray(previous)) return [value];
		previous.push(value);
		return previous;
	}
	/**
	* Set the default value, and optionally supply the description to be displayed in the help.
	*
	* @param {*} value
	* @param {string} [description]
	* @return {Argument}
	*/
	default(value, description) {
		this.defaultValue = value;
		this.defaultValueDescription = description;
		return this;
	}
	/**
	* Set the custom handler for processing CLI command arguments into argument values.
	*
	* @param {Function} [fn]
	* @return {Argument}
	*/
	argParser(fn) {
		this.parseArg = fn;
		return this;
	}
	/**
	* Only allow argument value to be one of choices.
	*
	* @param {string[]} values
	* @return {Argument}
	*/
	choices(values) {
		this.argChoices = values.slice();
		this.parseArg = (arg, previous) => {
			if (!this.argChoices.includes(arg)) throw new InvalidArgumentError(`Allowed choices are ${this.argChoices.join(", ")}.`);
			if (this.variadic) return this._collectValue(arg, previous);
			return arg;
		};
		return this;
	}
	/**
	* Make argument required.
	*
	* @returns {Argument}
	*/
	argRequired() {
		this.required = true;
		return this;
	}
	/**
	* Make argument optional.
	*
	* @returns {Argument}
	*/
	argOptional() {
		this.required = false;
		return this;
	}
};
/**
* Takes an argument and returns its human readable equivalent for help usage.
*
* @param {Argument} arg
* @return {string}
* @private
*/
function humanReadableArgName(arg) {
	const nameOutput = arg.name() + (arg.variadic === true ? "..." : "");
	return arg.required ? "<" + nameOutput + ">" : "[" + nameOutput + "]";
}
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/help.js
/**
* TypeScript import types for JSDoc, used by Visual Studio Code IntelliSense and `npm run typescript-checkJS`
* https://www.typescriptlang.org/docs/handbook/jsdoc-supported-types.html#import-types
* @typedef { import("./argument.js").Argument } Argument
* @typedef { import("./command.js").Command } Command
* @typedef { import("./option.js").Option } Option
*/
var Help = class {
	constructor() {
		this.helpWidth = void 0;
		this.minWidthToWrap = 40;
		this.sortSubcommands = false;
		this.sortOptions = false;
		this.showGlobalOptions = false;
	}
	/**
	* prepareContext is called by Commander after applying overrides from `Command.configureHelp()`
	* and just before calling `formatHelp()`.
	*
	* Commander just uses the helpWidth and the rest is provided for optional use by more complex subclasses.
	*
	* @param {{ error?: boolean, helpWidth?: number, outputHasColors?: boolean }} contextOptions
	*/
	prepareContext(contextOptions) {
		this.helpWidth = this.helpWidth ?? contextOptions.helpWidth ?? 80;
	}
	/**
	* Get an array of the visible subcommands. Includes a placeholder for the implicit help command, if there is one.
	*
	* @param {Command} cmd
	* @returns {Command[]}
	*/
	visibleCommands(cmd) {
		const visibleCommands = cmd.commands.filter((cmd) => !cmd._hidden);
		const helpCommand = cmd._getHelpCommand();
		if (helpCommand && !helpCommand._hidden) visibleCommands.push(helpCommand);
		if (this.sortSubcommands) visibleCommands.sort((a, b) => {
			return a.name().localeCompare(b.name());
		});
		return visibleCommands;
	}
	/**
	* Compare options for sort.
	*
	* @param {Option} a
	* @param {Option} b
	* @returns {number}
	*/
	compareOptions(a, b) {
		const getSortKey = (option) => {
			return option.short ? option.short.replace(/^-/, "") : option.long.replace(/^--/, "");
		};
		return getSortKey(a).localeCompare(getSortKey(b));
	}
	/**
	* Get an array of the visible options. Includes a placeholder for the implicit help option, if there is one.
	*
	* @param {Command} cmd
	* @returns {Option[]}
	*/
	visibleOptions(cmd) {
		const visibleOptions = cmd.options.filter((option) => !option.hidden);
		const helpOption = cmd._getHelpOption();
		if (helpOption && !helpOption.hidden) {
			const removeShort = helpOption.short && cmd._findOption(helpOption.short);
			const removeLong = helpOption.long && cmd._findOption(helpOption.long);
			if (!removeShort && !removeLong) visibleOptions.push(helpOption);
			else if (helpOption.long && !removeLong) visibleOptions.push(cmd.createOption(helpOption.long, helpOption.description).helpGroup(helpOption.helpGroupHeading));
			else if (helpOption.short && !removeShort) visibleOptions.push(cmd.createOption(helpOption.short, helpOption.description).helpGroup(helpOption.helpGroupHeading));
		}
		if (this.sortOptions) visibleOptions.sort(this.compareOptions);
		return visibleOptions;
	}
	/**
	* Get an array of the visible global options. (Not including help.)
	*
	* @param {Command} cmd
	* @returns {Option[]}
	*/
	visibleGlobalOptions(cmd) {
		if (!this.showGlobalOptions) return [];
		const globalOptions = [];
		for (let ancestorCmd = cmd.parent; ancestorCmd; ancestorCmd = ancestorCmd.parent) {
			const visibleOptions = ancestorCmd.options.filter((option) => !option.hidden);
			globalOptions.push(...visibleOptions);
		}
		if (this.sortOptions) globalOptions.sort(this.compareOptions);
		return globalOptions;
	}
	/**
	* Get an array of the arguments if any have a description.
	*
	* @param {Command} cmd
	* @returns {Argument[]}
	*/
	visibleArguments(cmd) {
		if (cmd._argsDescription) cmd.registeredArguments.forEach((argument) => {
			argument.description = argument.description || cmd._argsDescription[argument.name()] || "";
		});
		if (cmd.registeredArguments.find((argument) => argument.description)) return cmd.registeredArguments;
		return [];
	}
	/**
	* Get the command term to show in the list of subcommands.
	*
	* @param {Command} cmd
	* @returns {string}
	*/
	subcommandTerm(cmd) {
		const args = cmd.registeredArguments.map((arg) => humanReadableArgName(arg)).join(" ");
		return cmd._name + (cmd._aliases[0] ? "|" + cmd._aliases[0] : "") + (cmd.options.length ? " [options]" : "") + (args ? " " + args : "");
	}
	/**
	* Get the option term to show in the list of options.
	*
	* @param {Option} option
	* @returns {string}
	*/
	optionTerm(option) {
		return option.flags;
	}
	/**
	* Get the argument term to show in the list of arguments.
	*
	* @param {Argument} argument
	* @returns {string}
	*/
	argumentTerm(argument) {
		return argument.name();
	}
	/**
	* Get the longest command term length.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {number}
	*/
	longestSubcommandTermLength(cmd, helper) {
		return helper.visibleCommands(cmd).reduce((max, command) => {
			return Math.max(max, this.displayWidth(helper.styleSubcommandTerm(helper.subcommandTerm(command))));
		}, 0);
	}
	/**
	* Get the longest option term length.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {number}
	*/
	longestOptionTermLength(cmd, helper) {
		return helper.visibleOptions(cmd).reduce((max, option) => {
			return Math.max(max, this.displayWidth(helper.styleOptionTerm(helper.optionTerm(option))));
		}, 0);
	}
	/**
	* Get the longest global option term length.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {number}
	*/
	longestGlobalOptionTermLength(cmd, helper) {
		return helper.visibleGlobalOptions(cmd).reduce((max, option) => {
			return Math.max(max, this.displayWidth(helper.styleOptionTerm(helper.optionTerm(option))));
		}, 0);
	}
	/**
	* Get the longest argument term length.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {number}
	*/
	longestArgumentTermLength(cmd, helper) {
		return helper.visibleArguments(cmd).reduce((max, argument) => {
			return Math.max(max, this.displayWidth(helper.styleArgumentTerm(helper.argumentTerm(argument))));
		}, 0);
	}
	/**
	* Get the command usage to be displayed at the top of the built-in help.
	*
	* @param {Command} cmd
	* @returns {string}
	*/
	commandUsage(cmd) {
		let cmdName = cmd._name;
		if (cmd._aliases[0]) cmdName = cmdName + "|" + cmd._aliases[0];
		let ancestorCmdNames = "";
		for (let ancestorCmd = cmd.parent; ancestorCmd; ancestorCmd = ancestorCmd.parent) ancestorCmdNames = ancestorCmd.name() + " " + ancestorCmdNames;
		return ancestorCmdNames + cmdName + " " + cmd.usage();
	}
	/**
	* Get the description for the command.
	*
	* @param {Command} cmd
	* @returns {string}
	*/
	commandDescription(cmd) {
		return cmd.description();
	}
	/**
	* Get the subcommand summary to show in the list of subcommands.
	* (Fallback to description for backwards compatibility.)
	*
	* @param {Command} cmd
	* @returns {string}
	*/
	subcommandDescription(cmd) {
		return cmd.summary() || cmd.description();
	}
	/**
	* Get the option description to show in the list of options.
	*
	* @param {Option} option
	* @return {string}
	*/
	optionDescription(option) {
		const extraInfo = [];
		if (option.argChoices) extraInfo.push(`choices: ${option.argChoices.map((choice) => JSON.stringify(choice)).join(", ")}`);
		if (option.defaultValue !== void 0) {
			if (option.required || option.optional || option.isBoolean() && typeof option.defaultValue === "boolean") extraInfo.push(`default: ${option.defaultValueDescription || JSON.stringify(option.defaultValue)}`);
		}
		if (option.presetArg !== void 0 && option.optional) extraInfo.push(`preset: ${JSON.stringify(option.presetArg)}`);
		if (option.envVar !== void 0) extraInfo.push(`env: ${option.envVar}`);
		if (extraInfo.length > 0) {
			const extraDescription = `(${extraInfo.join(", ")})`;
			if (option.description) return `${option.description} ${extraDescription}`;
			return extraDescription;
		}
		return option.description;
	}
	/**
	* Get the argument description to show in the list of arguments.
	*
	* @param {Argument} argument
	* @return {string}
	*/
	argumentDescription(argument) {
		const extraInfo = [];
		if (argument.argChoices) extraInfo.push(`choices: ${argument.argChoices.map((choice) => JSON.stringify(choice)).join(", ")}`);
		if (argument.defaultValue !== void 0) extraInfo.push(`default: ${argument.defaultValueDescription || JSON.stringify(argument.defaultValue)}`);
		if (extraInfo.length > 0) {
			const extraDescription = `(${extraInfo.join(", ")})`;
			if (argument.description) return `${argument.description} ${extraDescription}`;
			return extraDescription;
		}
		return argument.description;
	}
	/**
	* Format a list of items, given a heading and an array of formatted items.
	*
	* @param {string} heading
	* @param {string[]} items
	* @param {Help} helper
	* @returns string[]
	*/
	formatItemList(heading, items, helper) {
		if (items.length === 0) return [];
		return [
			helper.styleTitle(heading),
			...items,
			""
		];
	}
	/**
	* Group items by their help group heading.
	*
	* @param {Command[] | Option[]} unsortedItems
	* @param {Command[] | Option[]} visibleItems
	* @param {Function} getGroup
	* @returns {Map<string, Command[] | Option[]>}
	*/
	groupItems(unsortedItems, visibleItems, getGroup) {
		const result = /* @__PURE__ */ new Map();
		unsortedItems.forEach((item) => {
			const group = getGroup(item);
			if (!result.has(group)) result.set(group, []);
		});
		visibleItems.forEach((item) => {
			const group = getGroup(item);
			if (!result.has(group)) result.set(group, []);
			result.get(group).push(item);
		});
		return result;
	}
	/**
	* Generate the built-in help text.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {string}
	*/
	formatHelp(cmd, helper) {
		const termWidth = helper.padWidth(cmd, helper);
		const helpWidth = helper.helpWidth ?? 80;
		function callFormatItem(term, description) {
			return helper.formatItem(term, termWidth, description, helper);
		}
		let output = [`${helper.styleTitle("Usage:")} ${helper.styleUsage(helper.commandUsage(cmd))}`, ""];
		const commandDescription = helper.commandDescription(cmd);
		if (commandDescription.length > 0) output = output.concat([helper.boxWrap(helper.styleCommandDescription(commandDescription), helpWidth), ""]);
		const argumentList = helper.visibleArguments(cmd).map((argument) => {
			return callFormatItem(helper.styleArgumentTerm(helper.argumentTerm(argument)), helper.styleArgumentDescription(helper.argumentDescription(argument)));
		});
		output = output.concat(this.formatItemList("Arguments:", argumentList, helper));
		this.groupItems(cmd.options, helper.visibleOptions(cmd), (option) => option.helpGroupHeading ?? "Options:").forEach((options, group) => {
			const optionList = options.map((option) => {
				return callFormatItem(helper.styleOptionTerm(helper.optionTerm(option)), helper.styleOptionDescription(helper.optionDescription(option)));
			});
			output = output.concat(this.formatItemList(group, optionList, helper));
		});
		if (helper.showGlobalOptions) {
			const globalOptionList = helper.visibleGlobalOptions(cmd).map((option) => {
				return callFormatItem(helper.styleOptionTerm(helper.optionTerm(option)), helper.styleOptionDescription(helper.optionDescription(option)));
			});
			output = output.concat(this.formatItemList("Global Options:", globalOptionList, helper));
		}
		this.groupItems(cmd.commands, helper.visibleCommands(cmd), (sub) => sub.helpGroup() || "Commands:").forEach((commands, group) => {
			const commandList = commands.map((sub) => {
				return callFormatItem(helper.styleSubcommandTerm(helper.subcommandTerm(sub)), helper.styleSubcommandDescription(helper.subcommandDescription(sub)));
			});
			output = output.concat(this.formatItemList(group, commandList, helper));
		});
		return output.join("\n");
	}
	/**
	* Return display width of string, ignoring ANSI escape sequences. Used in padding and wrapping calculations.
	*
	* @param {string} str
	* @returns {number}
	*/
	displayWidth(str) {
		return stripVTControlCharacters(str).length;
	}
	/**
	* Style the title for displaying in the help. Called with 'Usage:', 'Options:', etc.
	*
	* @param {string} str
	* @returns {string}
	*/
	styleTitle(str) {
		return str;
	}
	styleUsage(str) {
		return str.split(" ").map((word) => {
			if (word === "[options]") return this.styleOptionText(word);
			if (word === "[command]") return this.styleSubcommandText(word);
			if (word[0] === "[" || word[0] === "<") return this.styleArgumentText(word);
			return this.styleCommandText(word);
		}).join(" ");
	}
	styleCommandDescription(str) {
		return this.styleDescriptionText(str);
	}
	styleOptionDescription(str) {
		return this.styleDescriptionText(str);
	}
	styleSubcommandDescription(str) {
		return this.styleDescriptionText(str);
	}
	styleArgumentDescription(str) {
		return this.styleDescriptionText(str);
	}
	styleDescriptionText(str) {
		return str;
	}
	styleOptionTerm(str) {
		return this.styleOptionText(str);
	}
	styleSubcommandTerm(str) {
		return str.split(" ").map((word) => {
			if (word === "[options]") return this.styleOptionText(word);
			if (word[0] === "[" || word[0] === "<") return this.styleArgumentText(word);
			return this.styleSubcommandText(word);
		}).join(" ");
	}
	styleArgumentTerm(str) {
		return this.styleArgumentText(str);
	}
	styleOptionText(str) {
		return str;
	}
	styleArgumentText(str) {
		return str;
	}
	styleSubcommandText(str) {
		return str;
	}
	styleCommandText(str) {
		return str;
	}
	/**
	* Calculate the pad width from the maximum term length.
	*
	* @param {Command} cmd
	* @param {Help} helper
	* @returns {number}
	*/
	padWidth(cmd, helper) {
		return Math.max(helper.longestOptionTermLength(cmd, helper), helper.longestGlobalOptionTermLength(cmd, helper), helper.longestSubcommandTermLength(cmd, helper), helper.longestArgumentTermLength(cmd, helper));
	}
	/**
	* Detect manually wrapped and indented strings by checking for line break followed by whitespace.
	*
	* @param {string} str
	* @returns {boolean}
	*/
	preformatted(str) {
		return /\n[^\S\r\n]/.test(str);
	}
	/**
	* Format the "item", which consists of a term and description. Pad the term and wrap the description, indenting the following lines.
	*
	* So "TTT", 5, "DDD DDDD DD DDD" might be formatted for this.helpWidth=17 like so:
	*   TTT  DDD DDDD
	*        DD DDD
	*
	* @param {string} term
	* @param {number} termWidth
	* @param {string} description
	* @param {Help} helper
	* @returns {string}
	*/
	formatItem(term, termWidth, description, helper) {
		const itemIndent = 2;
		const itemIndentStr = " ".repeat(itemIndent);
		if (!description) return itemIndentStr + term;
		const paddedTerm = term.padEnd(termWidth + term.length - helper.displayWidth(term));
		const spacerWidth = 2;
		const remainingWidth = (this.helpWidth ?? 80) - termWidth - spacerWidth - itemIndent;
		let formattedDescription;
		if (remainingWidth < this.minWidthToWrap || helper.preformatted(description)) formattedDescription = description;
		else formattedDescription = helper.boxWrap(description, remainingWidth).replace(/\n/g, "\n" + " ".repeat(termWidth + spacerWidth));
		return itemIndentStr + paddedTerm + " ".repeat(spacerWidth) + formattedDescription.replace(/\n/g, `\n${itemIndentStr}`);
	}
	/**
	* Wrap a string at whitespace, preserving existing line breaks.
	* Wrapping is skipped if the width is less than `minWidthToWrap`.
	*
	* @param {string} str
	* @param {number} width
	* @returns {string}
	*/
	boxWrap(str, width) {
		if (width < this.minWidthToWrap) return str;
		const rawLines = str.split(/\r\n|\n/);
		const chunkPattern = /[\s]*[^\s]+/g;
		const wrappedLines = [];
		rawLines.forEach((line) => {
			const chunks = line.match(chunkPattern);
			if (chunks === null) {
				wrappedLines.push("");
				return;
			}
			let sumChunks = [chunks.shift()];
			let sumWidth = this.displayWidth(sumChunks[0]);
			chunks.forEach((chunk) => {
				const visibleWidth = this.displayWidth(chunk);
				if (sumWidth + visibleWidth <= width) {
					sumChunks.push(chunk);
					sumWidth += visibleWidth;
					return;
				}
				wrappedLines.push(sumChunks.join(""));
				const nextChunk = chunk.trimStart();
				sumChunks = [nextChunk];
				sumWidth = this.displayWidth(nextChunk);
			});
			wrappedLines.push(sumChunks.join(""));
		});
		return wrappedLines.join("\n");
	}
};
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/option.js
var Option = class {
	/**
	* Initialize a new `Option` with the given `flags` and `description`.
	*
	* @param {string} flags
	* @param {string} [description]
	*/
	constructor(flags, description) {
		this.flags = flags;
		this.description = description || "";
		this.required = flags.includes("<");
		this.optional = flags.includes("[");
		this.variadic = /\p{ID_Continue}\.\.\.[>\]]$/u.test(flags);
		this.mandatory = false;
		const optionFlags = splitOptionFlags(flags);
		this.short = optionFlags.shortFlag;
		this.long = optionFlags.longFlag;
		this.negate = false;
		if (this.long) this.negate = this.long.startsWith("--no-");
		this.defaultValue = void 0;
		this.defaultValueDescription = void 0;
		this.presetArg = void 0;
		this.envVar = void 0;
		this.parseArg = void 0;
		this.hidden = false;
		this.argChoices = void 0;
		this.conflictsWith = [];
		this.implied = void 0;
		this.helpGroupHeading = void 0;
	}
	/**
	* Set the default value, and optionally supply the description to be displayed in the help.
	*
	* @param {*} value
	* @param {string} [description]
	* @return {Option}
	*/
	default(value, description) {
		this.defaultValue = value;
		this.defaultValueDescription = description;
		return this;
	}
	/**
	* Preset to use when option used without option-argument, especially optional but also boolean and negated.
	* The custom processing (parseArg) is called.
	*
	* @example
	* new Option('--color').default('GREYSCALE').preset('RGB');
	* new Option('--donate [amount]').preset('20').argParser(parseFloat);
	*
	* @param {*} arg
	* @return {Option}
	*/
	preset(arg) {
		this.presetArg = arg;
		return this;
	}
	/**
	* Add option name(s) that conflict with this option.
	* An error will be displayed if conflicting options are found during parsing.
	*
	* @example
	* new Option('--rgb').conflicts('cmyk');
	* new Option('--js').conflicts(['ts', 'jsx']);
	*
	* @param {(string | string[])} names
	* @return {Option}
	*/
	conflicts(names) {
		this.conflictsWith = this.conflictsWith.concat(names);
		return this;
	}
	/**
	* Specify implied option values for when this option is set and the implied options are not.
	*
	* The custom processing (parseArg) is not called on the implied values.
	*
	* @example
	* program
	*   .addOption(new Option('--log', 'write logging information to file'))
	*   .addOption(new Option('--trace', 'log extra details').implies({ log: 'trace.txt' }));
	*
	* @param {object} impliedOptionValues
	* @return {Option}
	*/
	implies(impliedOptionValues) {
		let newImplied = impliedOptionValues;
		if (typeof impliedOptionValues === "string") newImplied = { [impliedOptionValues]: true };
		this.implied = Object.assign(this.implied || {}, newImplied);
		return this;
	}
	/**
	* Set environment variable to check for option value.
	*
	* An environment variable is only used if when processed the current option value is
	* undefined, or the source of the current value is 'default' or 'config' or 'env'.
	*
	* @param {string} name
	* @return {Option}
	*/
	env(name) {
		this.envVar = name;
		return this;
	}
	/**
	* Set the custom handler for processing CLI option arguments into option values.
	*
	* @param {Function} [fn]
	* @return {Option}
	*/
	argParser(fn) {
		this.parseArg = fn;
		return this;
	}
	/**
	* Whether the option is mandatory and must have a value after parsing.
	*
	* @param {boolean} [mandatory=true]
	* @return {Option}
	*/
	makeOptionMandatory(mandatory = true) {
		this.mandatory = !!mandatory;
		return this;
	}
	/**
	* Hide option in help.
	*
	* @param {boolean} [hide=true]
	* @return {Option}
	*/
	hideHelp(hide = true) {
		this.hidden = !!hide;
		return this;
	}
	/**
	* @package
	*/
	_collectValue(value, previous) {
		if (previous === this.defaultValue || !Array.isArray(previous)) return [value];
		previous.push(value);
		return previous;
	}
	/**
	* Only allow option value to be one of choices.
	*
	* @param {string[]} values
	* @return {Option}
	*/
	choices(values) {
		this.argChoices = values.slice();
		this.parseArg = (arg, previous) => {
			if (!this.argChoices.includes(arg)) throw new InvalidArgumentError(`Allowed choices are ${this.argChoices.join(", ")}.`);
			if (this.variadic) return this._collectValue(arg, previous);
			return arg;
		};
		return this;
	}
	/**
	* Return option name.
	*
	* @return {string}
	*/
	name() {
		if (this.long) return this.long.replace(/^--/, "");
		return this.short.replace(/^-/, "");
	}
	/**
	* Return option name, in a camelcase format that can be used
	* as an object attribute key.
	*
	* @return {string}
	*/
	attributeName() {
		if (this.negate) return camelcase(this.name().replace(/^no-/, ""));
		return camelcase(this.name());
	}
	/**
	* Set the help group heading.
	*
	* @param {string} heading
	* @return {Option}
	*/
	helpGroup(heading) {
		this.helpGroupHeading = heading;
		return this;
	}
	/**
	* Check if `arg` matches the short or long flag.
	*
	* @param {string} arg
	* @return {boolean}
	* @package
	*/
	is(arg) {
		return this.short === arg || this.long === arg;
	}
	/**
	* Return whether a boolean option.
	*
	* Options are one of boolean, negated, required argument, or optional argument.
	*
	* @return {boolean}
	* @package
	*/
	isBoolean() {
		return !this.required && !this.optional && !this.negate;
	}
};
/**
* This class is to make it easier to work with dual options, without changing the existing
* implementation. We support separate dual options for separate positive and negative options,
* like `--build` and `--no-build`, which share a single option value. This works nicely for some
* use cases, but is tricky for others where we want separate behaviours despite
* the single shared option value.
*/
var DualOptions = class {
	/**
	* @param {Option[]} options
	*/
	constructor(options) {
		this.positiveOptions = /* @__PURE__ */ new Map();
		this.negativeOptions = /* @__PURE__ */ new Map();
		this.dualOptions = /* @__PURE__ */ new Set();
		options.forEach((option) => {
			if (option.negate) this.negativeOptions.set(option.attributeName(), option);
			else this.positiveOptions.set(option.attributeName(), option);
		});
		this.negativeOptions.forEach((value, key) => {
			if (this.positiveOptions.has(key)) this.dualOptions.add(key);
		});
	}
	/**
	* Did the value come from the option, and not from possible matching dual option?
	*
	* @param {*} value
	* @param {Option} option
	* @returns {boolean}
	*/
	valueFromOption(value, option) {
		const optionKey = option.attributeName();
		if (!this.dualOptions.has(optionKey)) return true;
		const preset = this.negativeOptions.get(optionKey).presetArg;
		const negativeValue = preset !== void 0 ? preset : false;
		return option.negate === (negativeValue === value);
	}
};
/**
* Convert string from kebab-case to camelCase.
*
* @param {string} str
* @return {string}
* @private
*/
function camelcase(str) {
	return str.split("-").reduce((str, word) => {
		return str + word[0].toUpperCase() + word.slice(1);
	});
}
/**
* Split the short and long flag out of something like '-m,--mixed <value>'
*
* @private
*/
function splitOptionFlags(flags) {
	let shortFlag;
	let longFlag;
	const shortFlagExp = /^-[^-]$/;
	const longFlagExp = /^--[^-]/;
	const flagParts = flags.split(/[ |,]+/).concat("guard");
	if (shortFlagExp.test(flagParts[0])) shortFlag = flagParts.shift();
	if (longFlagExp.test(flagParts[0])) longFlag = flagParts.shift();
	if (!shortFlag && shortFlagExp.test(flagParts[0])) shortFlag = flagParts.shift();
	if (!shortFlag && longFlagExp.test(flagParts[0])) {
		shortFlag = longFlag;
		longFlag = flagParts.shift();
	}
	if (flagParts[0].startsWith("-")) {
		const unsupportedFlag = flagParts[0];
		const baseError = `option creation failed due to '${unsupportedFlag}' in option flags '${flags}'`;
		if (/^-[^-][^-]/.test(unsupportedFlag)) throw new Error(`${baseError}
- a short flag is a single dash and a single character
  - either use a single dash and a single character (for a short flag)
  - or use a double dash for a long option (and can have two, like '--ws, --workspace')`);
		if (shortFlagExp.test(unsupportedFlag)) throw new Error(`${baseError}
- too many short flags`);
		if (longFlagExp.test(unsupportedFlag)) throw new Error(`${baseError}
- too many long flags`);
		throw new Error(`${baseError}
- unrecognised flag format`);
	}
	if (shortFlag === void 0 && longFlag === void 0) throw new Error(`option creation failed due to no flags found in '${flags}'.`);
	return {
		shortFlag,
		longFlag
	};
}
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/suggestSimilar.js
const maxDistance = 3;
function editDistance(a, b) {
	if (Math.abs(a.length - b.length) > maxDistance) return Math.max(a.length, b.length);
	const d = [];
	for (let i = 0; i <= a.length; i++) d[i] = [i];
	for (let j = 0; j <= b.length; j++) d[0][j] = j;
	for (let j = 1; j <= b.length; j++) for (let i = 1; i <= a.length; i++) {
		let cost;
		if (a[i - 1] === b[j - 1]) cost = 0;
		else cost = 1;
		d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
		if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
	}
	return d[a.length][b.length];
}
/**
* Find close matches, restricted to same number of edits.
*
* @param {string} word
* @param {string[]} candidates
* @returns {string}
*/
function suggestSimilar(word, candidates) {
	if (!candidates || candidates.length === 0) return "";
	candidates = Array.from(new Set(candidates));
	const searchingOptions = word.startsWith("--");
	if (searchingOptions) {
		word = word.slice(2);
		candidates = candidates.map((candidate) => candidate.slice(2));
	}
	let similar = [];
	let bestDistance = maxDistance;
	const minSimilarity = .4;
	candidates.forEach((candidate) => {
		if (candidate.length <= 1) return;
		const distance = editDistance(word, candidate);
		const length = Math.max(word.length, candidate.length);
		if ((length - distance) / length > minSimilarity) {
			if (distance < bestDistance) {
				bestDistance = distance;
				similar = [candidate];
			} else if (distance === bestDistance) similar.push(candidate);
		}
	});
	similar.sort((a, b) => a.localeCompare(b));
	if (searchingOptions) similar = similar.map((candidate) => `--${candidate}`);
	if (similar.length > 1) return `\n(Did you mean one of ${similar.join(", ")}?)`;
	if (similar.length === 1) return `\n(Did you mean ${similar[0]}?)`;
	return "";
}
// ../../node_modules/.pnpm/commander@15.1.0/node_modules/commander/lib/command.js
var Command = class Command extends EventEmitter {
	/**
	* Initialize a new `Command`.
	*
	* @param {string} [name]
	*/
	constructor(name) {
		super();
		/** @type {Command[]} */
		this.commands = [];
		/** @type {Option[]} */
		this.options = [];
		this.parent = null;
		this._allowUnknownOption = false;
		this._allowExcessArguments = false;
		/** @type {Argument[]} */
		this.registeredArguments = [];
		this._args = this.registeredArguments;
		/** @type {string[]} */
		this.args = [];
		this.rawArgs = [];
		this.processedArgs = [];
		this._scriptPath = null;
		this._name = name || "";
		this._optionValues = {};
		this._optionValueSources = {};
		this._storeOptionsAsProperties = false;
		this._actionHandler = null;
		this._executableHandler = false;
		this._executableFile = null;
		this._executableDir = null;
		this._defaultCommandName = null;
		this._exitCallback = null;
		this._aliases = [];
		this._combineFlagAndOptionalValue = true;
		this._description = "";
		this._summary = "";
		this._argsDescription = void 0;
		this._enablePositionalOptions = false;
		this._passThroughOptions = false;
		this._lifeCycleHooks = {};
		/** @type {(boolean | string)} */
		this._showHelpAfterError = false;
		this._showSuggestionAfterError = true;
		this._savedState = null;
		this._outputConfiguration = {
			writeOut: (str) => process$1.stdout.write(str),
			writeErr: (str) => process$1.stderr.write(str),
			outputError: (str, write) => write(str),
			getOutHelpWidth: () => process$1.stdout.isTTY ? process$1.stdout.columns : void 0,
			getErrHelpWidth: () => process$1.stderr.isTTY ? process$1.stderr.columns : void 0,
			getOutHasColors: () => useColor() ?? (process$1.stdout.isTTY && process$1.stdout.hasColors?.()),
			getErrHasColors: () => useColor() ?? (process$1.stderr.isTTY && process$1.stderr.hasColors?.()),
			stripColor: (str) => stripVTControlCharacters(str)
		};
		this._hidden = false;
		/** @type {(Option | null | undefined)} */
		this._helpOption = void 0;
		this._addImplicitHelpCommand = void 0;
		/** @type {Command} */
		this._helpCommand = void 0;
		this._helpConfiguration = {};
		/** @type {string | undefined} */
		this._helpGroupHeading = void 0;
		/** @type {string | undefined} */
		this._defaultCommandGroup = void 0;
		/** @type {string | undefined} */
		this._defaultOptionGroup = void 0;
	}
	/**
	* Copy settings that are useful to have in common across root command and subcommands.
	*
	* (Used internally when adding a command using `.command()` so subcommands inherit parent settings.)
	*
	* @param {Command} sourceCommand
	* @return {Command} `this` command for chaining
	*/
	copyInheritedSettings(sourceCommand) {
		this._outputConfiguration = sourceCommand._outputConfiguration;
		this._helpOption = sourceCommand._helpOption;
		this._helpCommand = sourceCommand._helpCommand;
		this._helpConfiguration = sourceCommand._helpConfiguration;
		this._exitCallback = sourceCommand._exitCallback;
		this._storeOptionsAsProperties = sourceCommand._storeOptionsAsProperties;
		this._combineFlagAndOptionalValue = sourceCommand._combineFlagAndOptionalValue;
		this._allowExcessArguments = sourceCommand._allowExcessArguments;
		this._enablePositionalOptions = sourceCommand._enablePositionalOptions;
		this._showHelpAfterError = sourceCommand._showHelpAfterError;
		this._showSuggestionAfterError = sourceCommand._showSuggestionAfterError;
		return this;
	}
	/**
	* @returns {Command[]}
	* @private
	*/
	_getCommandAndAncestors() {
		const result = [];
		for (let command = this; command; command = command.parent) result.push(command);
		return result;
	}
	/**
	* Define a command.
	*
	* There are two styles of command: pay attention to where to put the description.
	*
	* @example
	* // Command implemented using action handler (description is supplied separately to `.command`)
	* program
	*   .command('clone <source> [destination]')
	*   .description('clone a repository into a newly created directory')
	*   .action((source, destination) => {
	*     console.log('clone command called');
	*   });
	*
	* // Command implemented using separate executable file (description is second parameter to `.command`)
	* program
	*   .command('start <service>', 'start named service')
	*   .command('stop [service]', 'stop named service, or all if no name supplied');
	*
	* @param {string} nameAndArgs - command name and arguments, args are `<required>` or `[optional]` and last may also be `variadic...`
	* @param {(object | string)} [actionOptsOrExecDesc] - configuration options (for action), or description (for executable)
	* @param {object} [execOpts] - configuration options (for executable)
	* @return {Command} returns new command for action handler, or `this` for executable command
	*/
	command(nameAndArgs, actionOptsOrExecDesc, execOpts) {
		let desc = actionOptsOrExecDesc;
		let opts = execOpts;
		if (typeof desc === "object" && desc !== null) {
			opts = desc;
			desc = null;
		}
		opts = opts || {};
		const [, name, args] = nameAndArgs.match(/([^ ]+) *(.*)/);
		const cmd = this.createCommand(name);
		if (desc) {
			cmd.description(desc);
			cmd._executableHandler = true;
		}
		if (opts.isDefault) this._defaultCommandName = cmd._name;
		cmd._hidden = !!(opts.noHelp || opts.hidden);
		cmd._executableFile = opts.executableFile || null;
		if (args) cmd.arguments(args);
		this._registerCommand(cmd);
		cmd.parent = this;
		cmd.copyInheritedSettings(this);
		if (desc) return this;
		return cmd;
	}
	/**
	* Factory routine to create a new unattached command.
	*
	* See .command() for creating an attached subcommand, which uses this routine to
	* create the command. You can override createCommand to customise subcommands.
	*
	* @param {string} [name]
	* @return {Command} new command
	*/
	createCommand(name) {
		return new Command(name);
	}
	/**
	* You can customise the help with a subclass of Help by overriding createHelp,
	* or by overriding Help properties using configureHelp().
	*
	* @return {Help}
	*/
	createHelp() {
		return Object.assign(new Help(), this.configureHelp());
	}
	/**
	* You can customise the help by overriding Help properties using configureHelp(),
	* or with a subclass of Help by overriding createHelp().
	*
	* @param {object} [configuration] - configuration options
	* @return {(Command | object)} `this` command for chaining, or stored configuration
	*/
	configureHelp(configuration) {
		if (configuration === void 0) return this._helpConfiguration;
		this._helpConfiguration = configuration;
		return this;
	}
	/**
	* The default output goes to stdout and stderr. You can customise this for special
	* applications. You can also customise the display of errors by overriding outputError.
	*
	* The configuration properties are all functions:
	*
	*     // change how output being written, defaults to stdout and stderr
	*     writeOut(str)
	*     writeErr(str)
	*     // change how output being written for errors, defaults to writeErr
	*     outputError(str, write) // used for displaying errors and not used for displaying help
	*     // specify width for wrapping help
	*     getOutHelpWidth()
	*     getErrHelpWidth()
	*     // color support, currently only used with Help
	*     getOutHasColors()
	*     getErrHasColors()
	*     stripColor() // used to remove ANSI escape codes if output does not have colors
	*
	* @param {object} [configuration] - configuration options
	* @return {(Command | object)} `this` command for chaining, or stored configuration
	*/
	configureOutput(configuration) {
		if (configuration === void 0) return this._outputConfiguration;
		this._outputConfiguration = {
			...this._outputConfiguration,
			...configuration
		};
		return this;
	}
	/**
	* Display the help or a custom message after an error occurs.
	*
	* @param {(boolean|string)} [displayHelp]
	* @return {Command} `this` command for chaining
	*/
	showHelpAfterError(displayHelp = true) {
		if (typeof displayHelp !== "string") displayHelp = !!displayHelp;
		this._showHelpAfterError = displayHelp;
		return this;
	}
	/**
	* Display suggestion of similar commands for unknown commands, or options for unknown options.
	*
	* @param {boolean} [displaySuggestion]
	* @return {Command} `this` command for chaining
	*/
	showSuggestionAfterError(displaySuggestion = true) {
		this._showSuggestionAfterError = !!displaySuggestion;
		return this;
	}
	/**
	* Add a prepared subcommand.
	*
	* See .command() for creating an attached subcommand which inherits settings from its parent.
	*
	* @param {Command} cmd - new subcommand
	* @param {object} [opts] - configuration options
	* @return {Command} `this` command for chaining
	*/
	addCommand(cmd, opts) {
		if (!cmd._name) throw new Error(`Command passed to .addCommand() must have a name
- specify the name in Command constructor or using .name()`);
		opts = opts || {};
		if (opts.isDefault) this._defaultCommandName = cmd._name;
		if (opts.noHelp || opts.hidden) cmd._hidden = true;
		this._registerCommand(cmd);
		cmd.parent = this;
		cmd._checkForBrokenPassThrough();
		return this;
	}
	/**
	* Factory routine to create a new unattached argument.
	*
	* See .argument() for creating an attached argument, which uses this routine to
	* create the argument. You can override createArgument to return a custom argument.
	*
	* @param {string} name
	* @param {string} [description]
	* @return {Argument} new argument
	*/
	createArgument(name, description) {
		return new Argument(name, description);
	}
	/**
	* Define argument syntax for command.
	*
	* The default is that the argument is required, and you can explicitly
	* indicate this with <> around the name. Put [] around the name for an optional argument.
	*
	* @example
	* program.argument('<input-file>');
	* program.argument('[output-file]');
	*
	* @param {string} name
	* @param {string} [description]
	* @param {(Function|*)} [parseArg] - custom argument processing function or default value
	* @param {*} [defaultValue]
	* @return {Command} `this` command for chaining
	*/
	argument(name, description, parseArg, defaultValue) {
		const argument = this.createArgument(name, description);
		if (typeof parseArg === "function") argument.default(defaultValue).argParser(parseArg);
		else argument.default(parseArg);
		this.addArgument(argument);
		return this;
	}
	/**
	* Define argument syntax for command, adding multiple at once (without descriptions).
	*
	* See also .argument().
	*
	* @example
	* program.arguments('<cmd> [env]');
	*
	* @param {string} names
	* @return {Command} `this` command for chaining
	*/
	arguments(names) {
		names.trim().split(/ +/).forEach((detail) => {
			this.argument(detail);
		});
		return this;
	}
	/**
	* Define argument syntax for command, adding a prepared argument.
	*
	* @param {Argument} argument
	* @return {Command} `this` command for chaining
	*/
	addArgument(argument) {
		const previousArgument = this.registeredArguments.slice(-1)[0];
		if (previousArgument?.variadic) throw new Error(`only the last argument can be variadic '${previousArgument.name()}'`);
		if (argument.required && argument.defaultValue !== void 0 && argument.parseArg === void 0) throw new Error(`a default value for a required argument is never used: '${argument.name()}'`);
		this.registeredArguments.push(argument);
		return this;
	}
	/**
	* Customise or override default help command. By default a help command is automatically added if your command has subcommands.
	*
	* @example
	*    program.helpCommand('help [cmd]');
	*    program.helpCommand('help [cmd]', 'show help');
	*    program.helpCommand(false); // suppress default help command
	*    program.helpCommand(true); // add help command even if no subcommands
	*
	* @param {string|boolean} enableOrNameAndArgs - enable with custom name and/or arguments, or boolean to override whether added
	* @param {string} [description] - custom description
	* @return {Command} `this` command for chaining
	*/
	helpCommand(enableOrNameAndArgs, description) {
		if (typeof enableOrNameAndArgs === "boolean") {
			this._addImplicitHelpCommand = enableOrNameAndArgs;
			if (enableOrNameAndArgs && this._defaultCommandGroup) this._initCommandGroup(this._getHelpCommand());
			return this;
		}
		const [, helpName, helpArgs] = (enableOrNameAndArgs ?? "help [command]").match(/([^ ]+) *(.*)/);
		const helpDescription = description ?? "display help for command";
		const helpCommand = this.createCommand(helpName);
		helpCommand.helpOption(false);
		if (helpArgs) helpCommand.arguments(helpArgs);
		if (helpDescription) helpCommand.description(helpDescription);
		this._addImplicitHelpCommand = true;
		this._helpCommand = helpCommand;
		if (enableOrNameAndArgs || description) this._initCommandGroup(helpCommand);
		return this;
	}
	/**
	* Add prepared custom help command.
	*
	* @param {(Command|string|boolean)} helpCommand - custom help command, or deprecated enableOrNameAndArgs as for `.helpCommand()`
	* @param {string} [deprecatedDescription] - deprecated custom description used with custom name only
	* @return {Command} `this` command for chaining
	*/
	addHelpCommand(helpCommand, deprecatedDescription) {
		if (typeof helpCommand !== "object") {
			this.helpCommand(helpCommand, deprecatedDescription);
			return this;
		}
		this._addImplicitHelpCommand = true;
		this._helpCommand = helpCommand;
		this._initCommandGroup(helpCommand);
		return this;
	}
	/**
	* Lazy create help command.
	*
	* @return {(Command|null)}
	* @package
	*/
	_getHelpCommand() {
		if (this._addImplicitHelpCommand ?? (this.commands.length && !this._actionHandler && !this._findCommand("help"))) {
			if (this._helpCommand === void 0) this.helpCommand(void 0, void 0);
			return this._helpCommand;
		}
		return null;
	}
	/**
	* Add hook for life cycle event.
	*
	* @param {string} event
	* @param {Function} listener
	* @return {Command} `this` command for chaining
	*/
	hook(event, listener) {
		const allowedValues = [
			"preSubcommand",
			"preAction",
			"postAction"
		];
		if (!allowedValues.includes(event)) throw new Error(`Unexpected value for event passed to hook : '${event}'.
Expecting one of '${allowedValues.join("', '")}'`);
		if (this._lifeCycleHooks[event]) this._lifeCycleHooks[event].push(listener);
		else this._lifeCycleHooks[event] = [listener];
		return this;
	}
	/**
	* Register callback to use as replacement for calling process.exit.
	*
	* @param {Function} [fn] optional callback which will be passed a CommanderError, defaults to throwing
	* @return {Command} `this` command for chaining
	*/
	exitOverride(fn) {
		if (fn) this._exitCallback = fn;
		else this._exitCallback = (err) => {
			if (err.code !== "commander.executeSubCommandAsync") throw err;
		};
		return this;
	}
	/**
	* Call process.exit, and _exitCallback if defined.
	*
	* @param {number} exitCode exit code for using with process.exit
	* @param {string} code an id string representing the error
	* @param {string} message human-readable description of the error
	* @return never
	* @private
	*/
	_exit(exitCode, code, message) {
		if (this._exitCallback) this._exitCallback(new CommanderError(exitCode, code, message));
		process$1.exit(exitCode);
	}
	/**
	* Register callback `fn` for the command.
	*
	* @example
	* program
	*   .command('serve')
	*   .description('start service')
	*   .action(function() {
	*      // do work here
	*   });
	*
	* @param {Function} fn
	* @return {Command} `this` command for chaining
	*/
	action(fn) {
		const listener = (args) => {
			const expectedArgsCount = this.registeredArguments.length;
			const actionArgs = args.slice(0, expectedArgsCount);
			if (this._storeOptionsAsProperties) actionArgs[expectedArgsCount] = this;
			else actionArgs[expectedArgsCount] = this.opts();
			actionArgs.push(this);
			return fn.apply(this, actionArgs);
		};
		this._actionHandler = listener;
		return this;
	}
	/**
	* Factory routine to create a new unattached option.
	*
	* See .option() for creating an attached option, which uses this routine to
	* create the option. You can override createOption to return a custom option.
	*
	* @param {string} flags
	* @param {string} [description]
	* @return {Option} new option
	*/
	createOption(flags, description) {
		return new Option(flags, description);
	}
	/**
	* Wrap parseArgs to catch 'commander.invalidArgument'.
	*
	* @param {(Option | Argument)} target
	* @param {string} value
	* @param {*} previous
	* @param {string} invalidArgumentMessage
	* @private
	*/
	_callParseArg(target, value, previous, invalidArgumentMessage) {
		try {
			return target.parseArg(value, previous);
		} catch (err) {
			if (err.code === "commander.invalidArgument") {
				const message = `${invalidArgumentMessage} ${err.message}`;
				this.error(message, {
					exitCode: err.exitCode,
					code: err.code
				});
			}
			throw err;
		}
	}
	/**
	* Check for option flag conflicts.
	* Register option if no conflicts found, or throw on conflict.
	*
	* @param {Option} option
	* @private
	*/
	_registerOption(option) {
		const matchingOption = option.short && this._findOption(option.short) || option.long && this._findOption(option.long);
		if (matchingOption) {
			const matchingFlag = option.long && this._findOption(option.long) ? option.long : option.short;
			throw new Error(`Cannot add option '${option.flags}'${this._name && ` to command '${this._name}'`} due to conflicting flag '${matchingFlag}'
-  already used by option '${matchingOption.flags}'`);
		}
		this._initOptionGroup(option);
		this.options.push(option);
	}
	/**
	* Check for command name and alias conflicts with existing commands.
	* Register command if no conflicts found, or throw on conflict.
	*
	* @param {Command} command
	* @private
	*/
	_registerCommand(command) {
		const knownBy = (cmd) => {
			return [cmd.name()].concat(cmd.aliases());
		};
		const alreadyUsed = knownBy(command).find((name) => this._findCommand(name));
		if (alreadyUsed) {
			const existingCmd = knownBy(this._findCommand(alreadyUsed)).join("|");
			const newCmd = knownBy(command).join("|");
			throw new Error(`cannot add command '${newCmd}' as already have command '${existingCmd}'`);
		}
		this._initCommandGroup(command);
		this.commands.push(command);
	}
	/**
	* Add an option.
	*
	* @param {Option} option
	* @return {Command} `this` command for chaining
	*/
	addOption(option) {
		this._registerOption(option);
		const oname = option.name();
		const name = option.attributeName();
		if (option.defaultValue !== void 0) this.setOptionValueWithSource(name, option.defaultValue, "default");
		const handleOptionValue = (val, invalidValueMessage, valueSource) => {
			if (val == null && option.presetArg !== void 0) val = option.presetArg;
			const oldValue = this.getOptionValue(name);
			if (val !== null && option.parseArg) val = this._callParseArg(option, val, oldValue, invalidValueMessage);
			else if (val !== null && option.variadic) val = option._collectValue(val, oldValue);
			if (val == null) {
				if (option.negate) val = false;
				else if (option.isBoolean() || option.optional) val = true;
				else val = "";
			}
			this.setOptionValueWithSource(name, val, valueSource);
		};
		this.on("option:" + oname, (val) => {
			const invalidValueMessage = `error: option '${option.flags}' argument '${val}' is invalid.`;
			handleOptionValue(val, invalidValueMessage, "cli");
		});
		if (option.envVar) this.on("optionEnv:" + oname, (val) => {
			const invalidValueMessage = `error: option '${option.flags}' value '${val}' from env '${option.envVar}' is invalid.`;
			handleOptionValue(val, invalidValueMessage, "env");
		});
		return this;
	}
	/**
	* Internal implementation shared by .option() and .requiredOption()
	*
	* @return {Command} `this` command for chaining
	* @private
	*/
	_optionEx(config, flags, description, fn, defaultValue) {
		if (typeof flags === "object" && flags instanceof Option) throw new Error("To add an Option object use addOption() instead of option() or requiredOption()");
		const option = this.createOption(flags, description);
		option.makeOptionMandatory(!!config.mandatory);
		if (typeof fn === "function") option.default(defaultValue).argParser(fn);
		else if (fn instanceof RegExp) {
			const regex = fn;
			fn = (val, def) => {
				const m = regex.exec(val);
				return m ? m[0] : def;
			};
			option.default(defaultValue).argParser(fn);
		} else option.default(fn);
		return this.addOption(option);
	}
	/**
	* Define option with `flags`, `description`, and optional argument parsing function or `defaultValue` or both.
	*
	* The `flags` string contains the short and/or long flags, separated by comma, a pipe or space. A required
	* option-argument is indicated by `<>` and an optional option-argument by `[]`.
	*
	* See the README for more details, and see also addOption() and requiredOption().
	*
	* @example
	* program
	*     .option('-p, --pepper', 'add pepper')
	*     .option('--pt, --pizza-type <TYPE>', 'type of pizza') // required option-argument
	*     .option('-c, --cheese [CHEESE]', 'add extra cheese', 'mozzarella') // optional option-argument with default
	*     .option('-t, --tip <VALUE>', 'add tip to purchase cost', parseFloat) // custom parse function
	*
	* @param {string} flags
	* @param {string} [description]
	* @param {(Function|*)} [parseArg] - custom option processing function or default value
	* @param {*} [defaultValue]
	* @return {Command} `this` command for chaining
	*/
	option(flags, description, parseArg, defaultValue) {
		return this._optionEx({}, flags, description, parseArg, defaultValue);
	}
	/**
	* Add a required option which must have a value after parsing. This usually means
	* the option must be specified on the command line. (Otherwise the same as .option().)
	*
	* The `flags` string contains the short and/or long flags, separated by comma, a pipe or space.
	*
	* @param {string} flags
	* @param {string} [description]
	* @param {(Function|*)} [parseArg] - custom option processing function or default value
	* @param {*} [defaultValue]
	* @return {Command} `this` command for chaining
	*/
	requiredOption(flags, description, parseArg, defaultValue) {
		return this._optionEx({ mandatory: true }, flags, description, parseArg, defaultValue);
	}
	/**
	* Alter parsing of short flags with optional values.
	*
	* @example
	* // for `.option('-f,--flag [value]'):
	* program.combineFlagAndOptionalValue(true);  // `-f80` is treated like `--flag=80`, this is the default behaviour
	* program.combineFlagAndOptionalValue(false) // `-fb` is treated like `-f -b`
	*
	* @param {boolean} [combine] - if `true` or omitted, an optional value can be specified directly after the flag.
	* @return {Command} `this` command for chaining
	*/
	combineFlagAndOptionalValue(combine = true) {
		this._combineFlagAndOptionalValue = !!combine;
		return this;
	}
	/**
	* Allow unknown options on the command line.
	*
	* @param {boolean} [allowUnknown] - if `true` or omitted, no error will be thrown for unknown options.
	* @return {Command} `this` command for chaining
	*/
	allowUnknownOption(allowUnknown = true) {
		this._allowUnknownOption = !!allowUnknown;
		return this;
	}
	/**
	* Allow excess command-arguments on the command line. Pass false to make excess arguments an error.
	*
	* @param {boolean} [allowExcess] - if `true` or omitted, no error will be thrown for excess arguments.
	* @return {Command} `this` command for chaining
	*/
	allowExcessArguments(allowExcess = true) {
		this._allowExcessArguments = !!allowExcess;
		return this;
	}
	/**
	* Enable positional options. Positional means global options are specified before subcommands which lets
	* subcommands reuse the same option names, and also enables subcommands to turn on passThroughOptions.
	* The default behaviour is non-positional and global options may appear anywhere on the command line.
	*
	* @param {boolean} [positional]
	* @return {Command} `this` command for chaining
	*/
	enablePositionalOptions(positional = true) {
		this._enablePositionalOptions = !!positional;
		return this;
	}
	/**
	* Pass through options that come after command-arguments rather than treat them as command-options,
	* so actual command-options come before command-arguments. Turning this on for a subcommand requires
	* positional options to have been enabled on the program (parent commands).
	* The default behaviour is non-positional and options may appear before or after command-arguments.
	*
	* @param {boolean} [passThrough] for unknown options.
	* @return {Command} `this` command for chaining
	*/
	passThroughOptions(passThrough = true) {
		this._passThroughOptions = !!passThrough;
		this._checkForBrokenPassThrough();
		return this;
	}
	/**
	* @private
	*/
	_checkForBrokenPassThrough() {
		if (this.parent && this._passThroughOptions && !this.parent._enablePositionalOptions) throw new Error(`passThroughOptions cannot be used for '${this._name}' without turning on enablePositionalOptions for parent command(s)`);
	}
	/**
	* Whether to store option values as properties on command object,
	* or store separately (specify false). In both cases the option values can be accessed using .opts().
	*
	* @param {boolean} [storeAsProperties=true]
	* @return {Command} `this` command for chaining
	*/
	storeOptionsAsProperties(storeAsProperties = true) {
		if (this.options.length) throw new Error("call .storeOptionsAsProperties() before adding options");
		if (Object.keys(this._optionValues).length) throw new Error("call .storeOptionsAsProperties() before setting option values");
		this._storeOptionsAsProperties = !!storeAsProperties;
		return this;
	}
	/**
	* Retrieve option value.
	*
	* @param {string} key
	* @return {object} value
	*/
	getOptionValue(key) {
		if (this._storeOptionsAsProperties) return this[key];
		return this._optionValues[key];
	}
	/**
	* Store option value.
	*
	* @param {string} key
	* @param {object} value
	* @return {Command} `this` command for chaining
	*/
	setOptionValue(key, value) {
		return this.setOptionValueWithSource(key, value, void 0);
	}
	/**
	* Store option value and where the value came from.
	*
	* @param {string} key
	* @param {object} value
	* @param {string} source - expected values are default/config/env/cli/implied
	* @return {Command} `this` command for chaining
	*/
	setOptionValueWithSource(key, value, source) {
		if (this._storeOptionsAsProperties) this[key] = value;
		else this._optionValues[key] = value;
		this._optionValueSources[key] = source;
		return this;
	}
	/**
	* Get source of option value.
	* Expected values are default | config | env | cli | implied
	*
	* @param {string} key
	* @return {string}
	*/
	getOptionValueSource(key) {
		return this._optionValueSources[key];
	}
	/**
	* Get source of option value. See also .optsWithGlobals().
	* Expected values are default | config | env | cli | implied
	*
	* @param {string} key
	* @return {string}
	*/
	getOptionValueSourceWithGlobals(key) {
		let source;
		this._getCommandAndAncestors().forEach((cmd) => {
			if (Object.hasOwn(cmd._optionValueSources, key)) source = cmd.getOptionValueSource(key);
		});
		return source;
	}
	/**
	* Get user arguments from implied or explicit arguments.
	* Side-effects: set _scriptPath if args included script. Used for default program name, and subcommand searches.
	*
	* @private
	*/
	_prepareUserArgs(argv, parseOptions) {
		if (argv !== void 0 && !Array.isArray(argv)) throw new Error("first parameter to parse must be array or undefined");
		parseOptions = parseOptions || {};
		if (argv === void 0 && parseOptions.from === void 0) {
			if (process$1.versions?.electron) parseOptions.from = "electron";
			const execArgv = process$1.execArgv ?? [];
			if (execArgv.includes("-e") || execArgv.includes("--eval") || execArgv.includes("-p") || execArgv.includes("--print")) parseOptions.from = "eval";
		}
		if (argv === void 0) argv = process$1.argv;
		this.rawArgs = argv.slice();
		let userArgs;
		switch (parseOptions.from) {
			case void 0:
			case "node":
				this._scriptPath = argv[1];
				userArgs = argv.slice(2);
				break;
			case "electron":
				if (process$1.defaultApp) {
					this._scriptPath = argv[1];
					userArgs = argv.slice(2);
				} else userArgs = argv.slice(1);
				break;
			case "user":
				userArgs = argv.slice(0);
				break;
			case "eval":
				userArgs = argv.slice(1);
				break;
			default: throw new Error(`unexpected parse option { from: '${parseOptions.from}' }`);
		}
		if (!this._name && this._scriptPath) this.nameFromFilename(this._scriptPath);
		this._name = this._name || "program";
		return userArgs;
	}
	/**
	* Parse `argv`, setting options and invoking commands when defined.
	*
	* Use parseAsync instead of parse if any of your action handlers are async.
	*
	* Call with no parameters to parse `process.argv`. Detects Electron and special node options like `node --eval`. Easy mode!
	*
	* Or call with an array of strings to parse, and optionally where the user arguments start by specifying where the arguments are `from`:
	* - `'node'`: default, `argv[0]` is the application and `argv[1]` is the script being run, with user arguments after that
	* - `'electron'`: `argv[0]` is the application and `argv[1]` varies depending on whether the electron application is packaged
	* - `'user'`: just user arguments
	*
	* @example
	* program.parse(); // parse process.argv and auto-detect electron and special node flags
	* program.parse(process.argv); // assume argv[0] is app and argv[1] is script
	* program.parse(my-args, { from: 'user' }); // just user supplied arguments, nothing special about argv[0]
	*
	* @param {string[]} [argv] - optional, defaults to process.argv
	* @param {object} [parseOptions] - optionally specify style of options with from: node/user/electron
	* @param {string} [parseOptions.from] - where the args are from: 'node', 'user', 'electron'
	* @return {Command} `this` command for chaining
	*/
	parse(argv, parseOptions) {
		this._prepareForParse();
		const userArgs = this._prepareUserArgs(argv, parseOptions);
		this._parseCommand([], userArgs);
		return this;
	}
	/**
	* Parse `argv`, setting options and invoking commands when defined.
	*
	* Call with no parameters to parse `process.argv`. Detects Electron and special node options like `node --eval`. Easy mode!
	*
	* Or call with an array of strings to parse, and optionally where the user arguments start by specifying where the arguments are `from`:
	* - `'node'`: default, `argv[0]` is the application and `argv[1]` is the script being run, with user arguments after that
	* - `'electron'`: `argv[0]` is the application and `argv[1]` varies depending on whether the electron application is packaged
	* - `'user'`: just user arguments
	*
	* @example
	* await program.parseAsync(); // parse process.argv and auto-detect electron and special node flags
	* await program.parseAsync(process.argv); // assume argv[0] is app and argv[1] is script
	* await program.parseAsync(my-args, { from: 'user' }); // just user supplied arguments, nothing special about argv[0]
	*
	* @param {string[]} [argv]
	* @param {object} [parseOptions]
	* @param {string} parseOptions.from - where the args are from: 'node', 'user', 'electron'
	* @return {Promise}
	*/
	async parseAsync(argv, parseOptions) {
		this._prepareForParse();
		const userArgs = this._prepareUserArgs(argv, parseOptions);
		await this._parseCommand([], userArgs);
		return this;
	}
	_prepareForParse() {
		if (this._savedState === null) {
			this.options.filter((option) => option.negate && option.defaultValue === void 0 && this.getOptionValue(option.attributeName()) === void 0).forEach((option) => {
				const positiveLongFlag = option.long.replace(/^--no-/, "--");
				if (!this._findOption(positiveLongFlag)) this.setOptionValueWithSource(option.attributeName(), true, "default");
			});
			this.saveStateBeforeParse();
		} else this.restoreStateBeforeParse();
	}
	/**
	* Called the first time parse is called to save state and allow a restore before subsequent calls to parse.
	* Not usually called directly, but available for subclasses to save their custom state.
	*
	* This is called in a lazy way. Only commands used in parsing chain will have state saved.
	*/
	saveStateBeforeParse() {
		this._savedState = {
			_name: this._name,
			_optionValues: { ...this._optionValues },
			_optionValueSources: { ...this._optionValueSources }
		};
	}
	/**
	* Restore state before parse for calls after the first.
	* Not usually called directly, but available for subclasses to save their custom state.
	*
	* This is called in a lazy way. Only commands used in parsing chain will have state restored.
	*/
	restoreStateBeforeParse() {
		if (this._storeOptionsAsProperties) throw new Error(`Can not call parse again when storeOptionsAsProperties is true.
- either make a new Command for each call to parse, or stop storing options as properties`);
		this._name = this._savedState._name;
		this._scriptPath = null;
		this.rawArgs = [];
		this._optionValues = { ...this._savedState._optionValues };
		this._optionValueSources = { ...this._savedState._optionValueSources };
		this.args = [];
		this.processedArgs = [];
	}
	/**
	* Throw if expected executable is missing. Add lots of help for author.
	*
	* @param {string} executableFile
	* @param {string} executableDir
	* @param {string} subcommandName
	*/
	_checkForMissingExecutable(executableFile, executableDir, subcommandName) {
		if (fs.existsSync(executableFile)) return;
		const executableMissing = `'${executableFile}' does not exist
 - if '${subcommandName}' is not meant to be an executable command, remove description parameter from '.command()' and use '.description()' instead
 - if the default executable name is not suitable, use the executableFile option to supply a custom name or path
 - ${executableDir ? `searched for local subcommand relative to directory '${executableDir}'` : "no directory for search for local subcommand, use .executableDir() to supply a custom directory"}`;
		throw new Error(executableMissing);
	}
	/**
	* Execute a sub-command executable.
	*
	* @private
	*/
	_executeSubCommand(subcommand, args) {
		args = args.slice();
		const sourceExt = [
			".js",
			".ts",
			".tsx",
			".mjs",
			".cjs"
		];
		function findFile(baseDir, baseName) {
			const localBin = path.resolve(baseDir, baseName);
			if (fs.existsSync(localBin)) return localBin;
			if (sourceExt.includes(path.extname(baseName))) return void 0;
			const foundExt = sourceExt.find((ext) => fs.existsSync(`${localBin}${ext}`));
			if (foundExt) return `${localBin}${foundExt}`;
		}
		this._checkForMissingMandatoryOptions();
		this._checkForConflictingOptions();
		let executableFile = subcommand._executableFile || `${this._name}-${subcommand._name}`;
		let executableDir = this._executableDir || "";
		if (this._scriptPath) {
			let resolvedScriptPath;
			try {
				resolvedScriptPath = fs.realpathSync(this._scriptPath);
			} catch {
				resolvedScriptPath = this._scriptPath;
			}
			executableDir = path.resolve(path.dirname(resolvedScriptPath), executableDir);
		}
		if (executableDir) {
			let localFile = findFile(executableDir, executableFile);
			if (!localFile && !subcommand._executableFile && this._scriptPath) {
				const legacyName = path.basename(this._scriptPath, path.extname(this._scriptPath));
				if (legacyName !== this._name) localFile = findFile(executableDir, `${legacyName}-${subcommand._name}`);
			}
			executableFile = localFile || executableFile;
		}
		const launchWithNode = sourceExt.includes(path.extname(executableFile));
		let proc;
		if (process$1.platform !== "win32") {
			if (launchWithNode) {
				args.unshift(executableFile);
				args = incrementNodeInspectorPort(process$1.execArgv).concat(args);
				proc = childProcess.spawn(process$1.argv[0], args, { stdio: "inherit" });
			} else proc = childProcess.spawn(executableFile, args, { stdio: "inherit" });
		} else {
			this._checkForMissingExecutable(executableFile, executableDir, subcommand._name);
			args.unshift(executableFile);
			args = incrementNodeInspectorPort(process$1.execArgv).concat(args);
			proc = childProcess.spawn(process$1.execPath, args, { stdio: "inherit" });
		}
		if (!proc.killed) [
			"SIGUSR1",
			"SIGUSR2",
			"SIGTERM",
			"SIGINT",
			"SIGHUP"
		].forEach((signal) => {
			process$1.on(signal, () => {
				if (proc.killed === false && proc.exitCode === null) proc.kill(signal);
			});
		});
		const exitCallback = this._exitCallback;
		proc.on("close", (code) => {
			code = code ?? 1;
			if (!exitCallback) process$1.exit(code);
			else exitCallback(new CommanderError(code, "commander.executeSubCommandAsync", "(close)"));
		});
		proc.on("error", (err) => {
			if (err.code === "ENOENT") this._checkForMissingExecutable(executableFile, executableDir, subcommand._name);
			else if (err.code === "EACCES") throw new Error(`'${executableFile}' not executable`);
			if (!exitCallback) process$1.exit(1);
			else {
				const wrappedError = new CommanderError(1, "commander.executeSubCommandAsync", "(error)");
				wrappedError.nestedError = err;
				exitCallback(wrappedError);
			}
		});
		this.runningCommand = proc;
	}
	/**
	* @private
	*/
	_dispatchSubcommand(commandName, operands, unknown) {
		const subCommand = this._findCommand(commandName);
		if (!subCommand) this.help({ error: true });
		subCommand._prepareForParse();
		let promiseChain;
		promiseChain = this._chainOrCallSubCommandHook(promiseChain, subCommand, "preSubcommand");
		promiseChain = this._chainOrCall(promiseChain, () => {
			if (subCommand._executableHandler) this._executeSubCommand(subCommand, operands.concat(unknown));
			else return subCommand._parseCommand(operands, unknown);
		});
		return promiseChain;
	}
	/**
	* Invoke help directly if possible, or dispatch if necessary.
	* e.g. help foo
	*
	* @private
	*/
	_dispatchHelpCommand(subcommandName) {
		if (!subcommandName) this.help();
		const subCommand = this._findCommand(subcommandName);
		if (subCommand && !subCommand._executableHandler) subCommand.help();
		return this._dispatchSubcommand(subcommandName, [], [this._getHelpOption()?.long ?? this._getHelpOption()?.short ?? "--help"]);
	}
	/**
	* Check this.args against expected this.registeredArguments.
	*
	* @private
	*/
	_checkNumberOfArguments() {
		this.registeredArguments.forEach((arg, i) => {
			if (arg.required && this.args[i] == null) this.missingArgument(arg.name());
		});
		if (this.registeredArguments.length > 0 && this.registeredArguments[this.registeredArguments.length - 1].variadic) return;
		if (this.args.length > this.registeredArguments.length) this._excessArguments(this.args);
	}
	/**
	* Process this.args using this.registeredArguments and save as this.processedArgs!
	*
	* @private
	*/
	_processArguments() {
		const myParseArg = (argument, value, previous) => {
			let parsedValue = value;
			if (value !== null && argument.parseArg) {
				const invalidValueMessage = `error: command-argument value '${value}' is invalid for argument '${argument.name()}'.`;
				parsedValue = this._callParseArg(argument, value, previous, invalidValueMessage);
			}
			return parsedValue;
		};
		this._checkNumberOfArguments();
		const processedArgs = [];
		this.registeredArguments.forEach((declaredArg, index) => {
			let value = declaredArg.defaultValue;
			if (declaredArg.variadic) {
				if (index < this.args.length) {
					value = this.args.slice(index);
					if (declaredArg.parseArg) value = value.reduce((processed, v) => {
						return myParseArg(declaredArg, v, processed);
					}, declaredArg.defaultValue);
				} else if (value === void 0) value = [];
			} else if (index < this.args.length) {
				value = this.args[index];
				if (declaredArg.parseArg) value = myParseArg(declaredArg, value, declaredArg.defaultValue);
			}
			processedArgs[index] = value;
		});
		this.processedArgs = processedArgs;
	}
	/**
	* Once we have a promise we chain, but call synchronously until then.
	*
	* @param {(Promise|undefined)} promise
	* @param {Function} fn
	* @return {(Promise|undefined)}
	* @private
	*/
	_chainOrCall(promise, fn) {
		if (promise?.then && typeof promise.then === "function") return promise.then(() => fn());
		return fn();
	}
	/**
	*
	* @param {(Promise|undefined)} promise
	* @param {string} event
	* @return {(Promise|undefined)}
	* @private
	*/
	_chainOrCallHooks(promise, event) {
		let result = promise;
		const hooks = [];
		this._getCommandAndAncestors().reverse().filter((cmd) => cmd._lifeCycleHooks[event] !== void 0).forEach((hookedCommand) => {
			hookedCommand._lifeCycleHooks[event].forEach((callback) => {
				hooks.push({
					hookedCommand,
					callback
				});
			});
		});
		if (event === "postAction") hooks.reverse();
		hooks.forEach((hookDetail) => {
			result = this._chainOrCall(result, () => {
				return hookDetail.callback(hookDetail.hookedCommand, this);
			});
		});
		return result;
	}
	/**
	*
	* @param {(Promise|undefined)} promise
	* @param {Command} subCommand
	* @param {string} event
	* @return {(Promise|undefined)}
	* @private
	*/
	_chainOrCallSubCommandHook(promise, subCommand, event) {
		let result = promise;
		if (this._lifeCycleHooks[event] !== void 0) this._lifeCycleHooks[event].forEach((hook) => {
			result = this._chainOrCall(result, () => {
				return hook(this, subCommand);
			});
		});
		return result;
	}
	/**
	* Process arguments in context of this command.
	* Returns action result, in case it is a promise.
	*
	* @private
	*/
	_parseCommand(operands, unknown) {
		const parsed = this.parseOptions(unknown);
		this._parseOptionsEnv();
		this._parseOptionsImplied();
		operands = operands.concat(parsed.operands);
		unknown = parsed.unknown;
		this.args = operands.concat(unknown);
		if (operands && this._findCommand(operands[0])) return this._dispatchSubcommand(operands[0], operands.slice(1), unknown);
		if (this._getHelpCommand() && operands[0] === this._getHelpCommand().name()) return this._dispatchHelpCommand(operands[1]);
		if (this._defaultCommandName) {
			this._outputHelpIfRequested(unknown);
			return this._dispatchSubcommand(this._defaultCommandName, operands, unknown);
		}
		if (this.commands.length && this.args.length === 0 && !this._actionHandler && !this._defaultCommandName) this.help({ error: true });
		this._outputHelpIfRequested(parsed.unknown);
		this._checkForMissingMandatoryOptions();
		this._checkForConflictingOptions();
		const checkForUnknownOptions = () => {
			if (parsed.unknown.length > 0) this.unknownOption(parsed.unknown[0]);
		};
		const commandEvent = `command:${this.name()}`;
		if (this._actionHandler) {
			checkForUnknownOptions();
			this._processArguments();
			let promiseChain;
			promiseChain = this._chainOrCallHooks(promiseChain, "preAction");
			promiseChain = this._chainOrCall(promiseChain, () => this._actionHandler(this.processedArgs));
			if (this.parent) promiseChain = this._chainOrCall(promiseChain, () => {
				this.parent.emit(commandEvent, operands, unknown);
			});
			promiseChain = this._chainOrCallHooks(promiseChain, "postAction");
			return promiseChain;
		}
		if (this.parent?.listenerCount(commandEvent)) {
			checkForUnknownOptions();
			this._processArguments();
			this.parent.emit(commandEvent, operands, unknown);
		} else if (operands.length) {
			if (this._findCommand("*")) return this._dispatchSubcommand("*", operands, unknown);
			if (this.listenerCount("command:*")) this.emit("command:*", operands, unknown);
			else if (this.commands.length) this.unknownCommand();
			else {
				checkForUnknownOptions();
				this._processArguments();
			}
		} else if (this.commands.length) {
			checkForUnknownOptions();
			this.help({ error: true });
		} else {
			checkForUnknownOptions();
			this._processArguments();
		}
	}
	/**
	* Find matching command.
	*
	* @private
	* @return {Command | undefined}
	*/
	_findCommand(name) {
		if (!name) return void 0;
		return this.commands.find((cmd) => cmd._name === name || cmd._aliases.includes(name));
	}
	/**
	* Return an option matching `arg` if any.
	*
	* @param {string} arg
	* @return {Option}
	* @package
	*/
	_findOption(arg) {
		return this.options.find((option) => option.is(arg));
	}
	/**
	* Display an error message if a mandatory option does not have a value.
	* Called after checking for help flags in leaf subcommand.
	*
	* @private
	*/
	_checkForMissingMandatoryOptions() {
		this._getCommandAndAncestors().forEach((cmd) => {
			cmd.options.forEach((anOption) => {
				if (anOption.mandatory && cmd.getOptionValue(anOption.attributeName()) === void 0) cmd.missingMandatoryOptionValue(anOption);
			});
		});
	}
	/**
	* Display an error message if conflicting options are used together in this.
	*
	* @private
	*/
	_checkForConflictingLocalOptions() {
		const definedNonDefaultOptions = this.options.filter((option) => {
			const optionKey = option.attributeName();
			if (this.getOptionValue(optionKey) === void 0) return false;
			return this.getOptionValueSource(optionKey) !== "default";
		});
		definedNonDefaultOptions.filter((option) => option.conflictsWith.length > 0).forEach((option) => {
			const conflictingAndDefined = definedNonDefaultOptions.find((defined) => option.conflictsWith.includes(defined.attributeName()));
			if (conflictingAndDefined) this._conflictingOption(option, conflictingAndDefined);
		});
	}
	/**
	* Display an error message if conflicting options are used together.
	* Called after checking for help flags in leaf subcommand.
	*
	* @private
	*/
	_checkForConflictingOptions() {
		this._getCommandAndAncestors().forEach((cmd) => {
			cmd._checkForConflictingLocalOptions();
		});
	}
	/**
	* Parse options from `argv` removing known options,
	* and return argv split into operands and unknown arguments.
	*
	* Side effects: modifies command by storing options. Does not reset state if called again.
	*
	* Examples:
	*
	*     argv => operands, unknown
	*     --known kkk op => [op], []
	*     op --known kkk => [op], []
	*     sub --unknown uuu op => [sub], [--unknown uuu op]
	*     sub -- --unknown uuu op => [sub --unknown uuu op], []
	*
	* @param {string[]} args
	* @return {{operands: string[], unknown: string[]}}
	*/
	parseOptions(args) {
		const operands = [];
		const unknown = [];
		let dest = operands;
		function maybeOption(arg) {
			return arg.length > 1 && arg[0] === "-";
		}
		const negativeNumberArg = (arg) => {
			if (!/^-(\d+|\d*\.\d+)([eE][+-]?\d+)?$/.test(arg)) return false;
			return !this._getCommandAndAncestors().some((cmd) => cmd.options.map((opt) => opt.short).some((short) => /^-\d$/.test(short)));
		};
		let activeVariadicOption = null;
		let activeGroup = null;
		let i = 0;
		while (i < args.length || activeGroup) {
			const arg = activeGroup ?? args[i++];
			activeGroup = null;
			if (arg === "--") {
				if (dest === unknown) dest.push(arg);
				dest.push(...args.slice(i));
				break;
			}
			if (activeVariadicOption && (!maybeOption(arg) || negativeNumberArg(arg))) {
				this.emit(`option:${activeVariadicOption.name()}`, arg);
				continue;
			}
			activeVariadicOption = null;
			if (maybeOption(arg)) {
				const option = this._findOption(arg);
				if (option) {
					if (option.required) {
						const value = args[i++];
						if (value === void 0) this.optionMissingArgument(option);
						this.emit(`option:${option.name()}`, value);
					} else if (option.optional) {
						let value = null;
						if (i < args.length && (!maybeOption(args[i]) || negativeNumberArg(args[i]))) value = args[i++];
						this.emit(`option:${option.name()}`, value);
					} else this.emit(`option:${option.name()}`);
					activeVariadicOption = option.variadic ? option : null;
					continue;
				}
			}
			if (arg.length > 2 && arg[0] === "-" && arg[1] !== "-") {
				const option = this._findOption(`-${arg[1]}`);
				if (option) {
					if (option.required || option.optional && this._combineFlagAndOptionalValue) this.emit(`option:${option.name()}`, arg.slice(2));
					else {
						this.emit(`option:${option.name()}`);
						activeGroup = `-${arg.slice(2)}`;
					}
					continue;
				}
			}
			if (/^--[^=]+=/.test(arg)) {
				const index = arg.indexOf("=");
				const option = this._findOption(arg.slice(0, index));
				if (option && (option.required || option.optional)) {
					this.emit(`option:${option.name()}`, arg.slice(index + 1));
					continue;
				}
			}
			if (dest === operands && maybeOption(arg) && !(this.commands.length === 0 && negativeNumberArg(arg))) dest = unknown;
			if ((this._enablePositionalOptions || this._passThroughOptions) && operands.length === 0 && unknown.length === 0) {
				if (this._findCommand(arg)) {
					operands.push(arg);
					unknown.push(...args.slice(i));
					break;
				} else if (this._getHelpCommand() && arg === this._getHelpCommand().name()) {
					operands.push(arg, ...args.slice(i));
					break;
				} else if (this._defaultCommandName) {
					unknown.push(arg, ...args.slice(i));
					break;
				}
			}
			if (this._passThroughOptions) {
				dest.push(arg, ...args.slice(i));
				break;
			}
			dest.push(arg);
		}
		return {
			operands,
			unknown
		};
	}
	/**
	* Return an object containing local option values as key-value pairs.
	*
	* @return {object}
	*/
	opts() {
		if (this._storeOptionsAsProperties) {
			const result = {};
			const len = this.options.length;
			for (let i = 0; i < len; i++) {
				const key = this.options[i].attributeName();
				result[key] = key === this._versionOptionName ? this._version : this[key];
			}
			return result;
		}
		return this._optionValues;
	}
	/**
	* Return an object containing merged local and global option values as key-value pairs.
	*
	* @return {object}
	*/
	optsWithGlobals() {
		return this._getCommandAndAncestors().reduce((combinedOptions, cmd) => Object.assign(combinedOptions, cmd.opts()), {});
	}
	/**
	* Display error message and exit (or call exitOverride).
	*
	* @param {string} message
	* @param {object} [errorOptions]
	* @param {string} [errorOptions.code] - an id string representing the error
	* @param {number} [errorOptions.exitCode] - used with process.exit
	*/
	error(message, errorOptions) {
		this._outputConfiguration.outputError(`${message}\n`, this._outputConfiguration.writeErr);
		if (typeof this._showHelpAfterError === "string") this._outputConfiguration.writeErr(`${this._showHelpAfterError}\n`);
		else if (this._showHelpAfterError) {
			this._outputConfiguration.writeErr("\n");
			this.outputHelp({ error: true });
		}
		const config = errorOptions || {};
		const exitCode = config.exitCode || 1;
		const code = config.code || "commander.error";
		this._exit(exitCode, code, message);
	}
	/**
	* Apply any option related environment variables, if option does
	* not have a value from cli or client code.
	*
	* @private
	*/
	_parseOptionsEnv() {
		this.options.forEach((option) => {
			if (option.envVar && option.envVar in process$1.env) {
				const optionKey = option.attributeName();
				if (this.getOptionValue(optionKey) === void 0 || [
					"default",
					"config",
					"env"
				].includes(this.getOptionValueSource(optionKey))) {
					if (option.required || option.optional) this.emit(`optionEnv:${option.name()}`, process$1.env[option.envVar]);
					else this.emit(`optionEnv:${option.name()}`);
				}
			}
		});
	}
	/**
	* Apply any implied option values, if option is undefined or default value.
	*
	* @private
	*/
	_parseOptionsImplied() {
		const dualHelper = new DualOptions(this.options);
		const hasCustomOptionValue = (optionKey) => {
			return this.getOptionValue(optionKey) !== void 0 && !["default", "implied"].includes(this.getOptionValueSource(optionKey));
		};
		this.options.filter((option) => option.implied !== void 0 && hasCustomOptionValue(option.attributeName()) && dualHelper.valueFromOption(this.getOptionValue(option.attributeName()), option)).forEach((option) => {
			Object.keys(option.implied).filter((impliedKey) => !hasCustomOptionValue(impliedKey)).forEach((impliedKey) => {
				this.setOptionValueWithSource(impliedKey, option.implied[impliedKey], "implied");
			});
		});
	}
	/**
	* Argument `name` is missing.
	*
	* @param {string} name
	* @private
	*/
	missingArgument(name) {
		const message = `error: missing required argument '${name}'`;
		this.error(message, { code: "commander.missingArgument" });
	}
	/**
	* `Option` is missing an argument.
	*
	* @param {Option} option
	* @private
	*/
	optionMissingArgument(option) {
		const message = `error: option '${option.flags}' argument missing`;
		this.error(message, { code: "commander.optionMissingArgument" });
	}
	/**
	* `Option` does not have a value, and is a mandatory option.
	*
	* @param {Option} option
	* @private
	*/
	missingMandatoryOptionValue(option) {
		const message = `error: required option '${option.flags}' not specified`;
		this.error(message, { code: "commander.missingMandatoryOptionValue" });
	}
	/**
	* `Option` conflicts with another option.
	*
	* @param {Option} option
	* @param {Option} conflictingOption
	* @private
	*/
	_conflictingOption(option, conflictingOption) {
		const findBestOptionFromValue = (option) => {
			const optionKey = option.attributeName();
			const optionValue = this.getOptionValue(optionKey);
			const negativeOption = this.options.find((target) => target.negate && optionKey === target.attributeName());
			const positiveOption = this.options.find((target) => !target.negate && optionKey === target.attributeName());
			if (negativeOption && (negativeOption.presetArg === void 0 && optionValue === false || negativeOption.presetArg !== void 0 && optionValue === negativeOption.presetArg)) return negativeOption;
			return positiveOption || option;
		};
		const getErrorMessage = (option) => {
			const bestOption = findBestOptionFromValue(option);
			const optionKey = bestOption.attributeName();
			if (this.getOptionValueSource(optionKey) === "env") return `environment variable '${bestOption.envVar}'`;
			return `option '${bestOption.flags}'`;
		};
		const message = `error: ${getErrorMessage(option)} cannot be used with ${getErrorMessage(conflictingOption)}`;
		this.error(message, { code: "commander.conflictingOption" });
	}
	/**
	* Unknown option `flag`.
	*
	* @param {string} flag
	* @private
	*/
	unknownOption(flag) {
		if (this._allowUnknownOption) return;
		let suggestion = "";
		if (flag.startsWith("--") && this._showSuggestionAfterError) {
			let candidateFlags = [];
			let command = this;
			do {
				const moreFlags = command.createHelp().visibleOptions(command).filter((option) => option.long).map((option) => option.long);
				candidateFlags = candidateFlags.concat(moreFlags);
				command = command.parent;
			} while (command && !command._enablePositionalOptions);
			suggestion = suggestSimilar(flag, candidateFlags);
		}
		const message = `error: unknown option '${flag}'${suggestion}`;
		this.error(message, { code: "commander.unknownOption" });
	}
	/**
	* Excess arguments, more than expected.
	*
	* @param {string[]} receivedArgs
	* @private
	*/
	_excessArguments(receivedArgs) {
		if (this._allowExcessArguments) return;
		const expected = this.registeredArguments.length;
		const s = expected === 1 ? "" : "s";
		const received = receivedArgs.length;
		const message = `error: too many arguments${this.parent ? ` for '${this.name()}'` : ""}. Expected ${expected} argument${s} but got ${received}: ${receivedArgs.join(", ")}.`;
		this.error(message, { code: "commander.excessArguments" });
	}
	/**
	* Unknown command.
	*
	* @private
	*/
	unknownCommand() {
		const unknownName = this.args[0];
		let suggestion = "";
		if (this._showSuggestionAfterError) {
			const candidateNames = [];
			this.createHelp().visibleCommands(this).forEach((command) => {
				candidateNames.push(command.name());
				if (command.alias()) candidateNames.push(command.alias());
			});
			suggestion = suggestSimilar(unknownName, candidateNames);
		}
		const message = `error: unknown command '${unknownName}'${suggestion}`;
		this.error(message, { code: "commander.unknownCommand" });
	}
	/**
	* Get or set the program version.
	*
	* This method auto-registers the "-V, --version" option which will print the version number.
	*
	* You can optionally supply the flags and description to override the defaults.
	*
	* @param {string} [str]
	* @param {string} [flags]
	* @param {string} [description]
	* @return {(this | string | undefined)} `this` command for chaining, or version string if no arguments
	*/
	version(str, flags, description) {
		if (str === void 0) return this._version;
		this._version = str;
		flags = flags || "-V, --version";
		description = description || "output the version number";
		const versionOption = this.createOption(flags, description);
		this._versionOptionName = versionOption.attributeName();
		this._registerOption(versionOption);
		this.on("option:" + versionOption.name(), () => {
			this._outputConfiguration.writeOut(`${str}\n`);
			this._exit(0, "commander.version", str);
		});
		return this;
	}
	/**
	* Set the description.
	*
	* @param {string} [str]
	* @param {object} [argsDescription]
	* @return {(string|Command)}
	*/
	description(str, argsDescription) {
		if (str === void 0 && argsDescription === void 0) return this._description;
		this._description = str;
		if (argsDescription) this._argsDescription = argsDescription;
		return this;
	}
	/**
	* Set the summary. Used when listed as subcommand of parent.
	*
	* @param {string} [str]
	* @return {(string|Command)}
	*/
	summary(str) {
		if (str === void 0) return this._summary;
		this._summary = str;
		return this;
	}
	/**
	* Set an alias for the command.
	*
	* You may call more than once to add multiple aliases. Only the first alias is shown in the auto-generated help.
	*
	* @param {string} [alias]
	* @return {(string|Command)}
	*/
	alias(alias) {
		if (alias === void 0) return this._aliases[0];
		/** @type {Command} */
		let command = this;
		if (this.commands.length !== 0 && this.commands[this.commands.length - 1]._executableHandler) command = this.commands[this.commands.length - 1];
		if (alias === command._name) throw new Error("Command alias can't be the same as its name");
		const matchingCommand = this.parent?._findCommand(alias);
		if (matchingCommand) {
			const existingCmd = [matchingCommand.name()].concat(matchingCommand.aliases()).join("|");
			throw new Error(`cannot add alias '${alias}' to command '${this.name()}' as already have command '${existingCmd}'`);
		}
		command._aliases.push(alias);
		return this;
	}
	/**
	* Set aliases for the command.
	*
	* Only the first alias is shown in the auto-generated help.
	*
	* @param {string[]} [aliases]
	* @return {(string[]|Command)}
	*/
	aliases(aliases) {
		if (aliases === void 0) return this._aliases;
		aliases.forEach((alias) => this.alias(alias));
		return this;
	}
	/**
	* Set / get the command usage `str`.
	*
	* @param {string} [str]
	* @return {(string|Command)}
	*/
	usage(str) {
		if (str === void 0) {
			if (this._usage) return this._usage;
			const args = this.registeredArguments.map((arg) => {
				return humanReadableArgName(arg);
			});
			return [].concat(this.options.length || this._helpOption !== null ? "[options]" : [], this.commands.length ? "[command]" : [], this.registeredArguments.length ? args : []).join(" ");
		}
		this._usage = str;
		return this;
	}
	/**
	* Get or set the name of the command.
	*
	* @param {string} [str]
	* @return {(string|Command)}
	*/
	name(str) {
		if (str === void 0) return this._name;
		this._name = str;
		return this;
	}
	/**
	* Set/get the help group heading for this subcommand in parent command's help.
	*
	* @param {string} [heading]
	* @return {Command | string}
	*/
	helpGroup(heading) {
		if (heading === void 0) return this._helpGroupHeading ?? "";
		this._helpGroupHeading = heading;
		return this;
	}
	/**
	* Set/get the default help group heading for subcommands added to this command.
	* (This does not override a group set directly on the subcommand using .helpGroup().)
	*
	* @example
	* program.commandsGroup('Development Commands:');
	* program.command('watch')...
	* program.command('lint')...
	* ...
	*
	* @param {string} [heading]
	* @returns {Command | string}
	*/
	commandsGroup(heading) {
		if (heading === void 0) return this._defaultCommandGroup ?? "";
		this._defaultCommandGroup = heading;
		return this;
	}
	/**
	* Set/get the default help group heading for options added to this command.
	* (This does not override a group set directly on the option using .helpGroup().)
	*
	* @example
	* program
	*   .optionsGroup('Development Options:')
	*   .option('-d, --debug', 'output extra debugging')
	*   .option('-p, --profile', 'output profiling information')
	*
	* @param {string} [heading]
	* @returns {Command | string}
	*/
	optionsGroup(heading) {
		if (heading === void 0) return this._defaultOptionGroup ?? "";
		this._defaultOptionGroup = heading;
		return this;
	}
	/**
	* @param {Option} option
	* @private
	*/
	_initOptionGroup(option) {
		if (this._defaultOptionGroup && !option.helpGroupHeading) option.helpGroup(this._defaultOptionGroup);
	}
	/**
	* @param {Command} cmd
	* @private
	*/
	_initCommandGroup(cmd) {
		if (this._defaultCommandGroup && !cmd.helpGroup()) cmd.helpGroup(this._defaultCommandGroup);
	}
	/**
	* Set the name of the command from script filename, such as process.argv[1],
	* or import.meta.filename.
	*
	* (Used internally and public although not documented in README.)
	*
	* @example
	* program.nameFromFilename(import.meta.filename);
	*
	* @param {string} filename
	* @return {Command}
	*/
	nameFromFilename(filename) {
		this._name = path.basename(filename, path.extname(filename));
		return this;
	}
	/**
	* Get or set the directory for searching for executable subcommands of this command.
	*
	* @example
	* program.executableDir(import.meta.dirname);
	* // or
	* program.executableDir('subcommands');
	*
	* @param {string} [path]
	* @return {(string|null|Command)}
	*/
	executableDir(path) {
		if (path === void 0) return this._executableDir;
		this._executableDir = path;
		return this;
	}
	/**
	* Return program help documentation.
	*
	* @param {{ error: boolean }} [contextOptions] - pass {error:true} to wrap for stderr instead of stdout
	* @return {string}
	*/
	helpInformation(contextOptions) {
		const helper = this.createHelp();
		const context = this._getOutputContext(contextOptions);
		helper.prepareContext({
			error: context.error,
			helpWidth: context.helpWidth,
			outputHasColors: context.hasColors
		});
		const text = helper.formatHelp(this, helper);
		if (context.hasColors) return text;
		return this._outputConfiguration.stripColor(text);
	}
	/**
	* @typedef HelpContext
	* @type {object}
	* @property {boolean} error
	* @property {number} helpWidth
	* @property {boolean} hasColors
	* @property {function} write - includes stripColor if needed
	*
	* @returns {HelpContext}
	* @private
	*/
	_getOutputContext(contextOptions) {
		contextOptions = contextOptions || {};
		const error = !!contextOptions.error;
		let baseWrite;
		let hasColors;
		let helpWidth;
		if (error) {
			baseWrite = (str) => this._outputConfiguration.writeErr(str);
			hasColors = this._outputConfiguration.getErrHasColors();
			helpWidth = this._outputConfiguration.getErrHelpWidth();
		} else {
			baseWrite = (str) => this._outputConfiguration.writeOut(str);
			hasColors = this._outputConfiguration.getOutHasColors();
			helpWidth = this._outputConfiguration.getOutHelpWidth();
		}
		const write = (str) => {
			if (!hasColors) str = this._outputConfiguration.stripColor(str);
			return baseWrite(str);
		};
		return {
			error,
			write,
			hasColors,
			helpWidth
		};
	}
	/**
	* Output help information for this command.
	*
	* Outputs built-in help, and custom text added using `.addHelpText()`.
	*
	* @param {{ error: boolean } | Function} [contextOptions] - pass {error:true} to write to stderr instead of stdout
	*/
	outputHelp(contextOptions) {
		let deprecatedCallback;
		if (typeof contextOptions === "function") {
			deprecatedCallback = contextOptions;
			contextOptions = void 0;
		}
		const outputContext = this._getOutputContext(contextOptions);
		/** @type {HelpTextEventContext} */
		const eventContext = {
			error: outputContext.error,
			write: outputContext.write,
			command: this
		};
		this._getCommandAndAncestors().reverse().forEach((command) => command.emit("beforeAllHelp", eventContext));
		this.emit("beforeHelp", eventContext);
		let helpInformation = this.helpInformation({ error: outputContext.error });
		if (deprecatedCallback) {
			helpInformation = deprecatedCallback(helpInformation);
			if (typeof helpInformation !== "string" && !Buffer.isBuffer(helpInformation)) throw new Error("outputHelp callback must return a string or a Buffer");
		}
		outputContext.write(helpInformation);
		if (this._getHelpOption()?.long) this.emit(this._getHelpOption().long);
		this.emit("afterHelp", eventContext);
		this._getCommandAndAncestors().forEach((command) => command.emit("afterAllHelp", eventContext));
	}
	/**
	* You can pass in flags and a description to customise the built-in help option.
	* Pass in false to disable the built-in help option.
	*
	* @example
	* program.helpOption('-?, --help', 'show help'); // customise
	* program.helpOption(false); // disable
	*
	* @param {(string | boolean)} flags
	* @param {string} [description]
	* @return {Command} `this` command for chaining
	*/
	helpOption(flags, description) {
		if (typeof flags === "boolean") {
			if (flags) {
				if (this._helpOption === null) this._helpOption = void 0;
				if (this._defaultOptionGroup) this._initOptionGroup(this._getHelpOption());
			} else this._helpOption = null;
			return this;
		}
		this._helpOption = this.createOption(flags ?? "-h, --help", description ?? "display help for command");
		if (flags || description) this._initOptionGroup(this._helpOption);
		return this;
	}
	/**
	* Lazy create help option.
	* Returns null if has been disabled with .helpOption(false).
	*
	* @returns {(Option | null)} the help option
	* @package
	*/
	_getHelpOption() {
		if (this._helpOption === void 0) this.helpOption(void 0, void 0);
		return this._helpOption;
	}
	/**
	* Supply your own option to use for the built-in help option.
	* This is an alternative to using helpOption() to customise the flags and description etc.
	*
	* @param {Option} option
	* @return {Command} `this` command for chaining
	*/
	addHelpOption(option) {
		this._helpOption = option;
		this._initOptionGroup(option);
		return this;
	}
	/**
	* Output help information and exit.
	*
	* Outputs built-in help, and custom text added using `.addHelpText()`.
	*
	* @param {{ error: boolean }} [contextOptions] - pass {error:true} to write to stderr instead of stdout
	*/
	help(contextOptions) {
		this.outputHelp(contextOptions);
		let exitCode = Number(process$1.exitCode ?? 0);
		if (exitCode === 0 && contextOptions && typeof contextOptions !== "function" && contextOptions.error) exitCode = 1;
		this._exit(exitCode, "commander.help", "(outputHelp)");
	}
	/**
	* // Do a little typing to coordinate emit and listener for the help text events.
	* @typedef HelpTextEventContext
	* @type {object}
	* @property {boolean} error
	* @property {Command} command
	* @property {function} write
	*/
	/**
	* Add additional text to be displayed with the built-in help.
	*
	* Position is 'before' or 'after' to affect just this command,
	* and 'beforeAll' or 'afterAll' to affect this command and all its subcommands.
	*
	* @param {string} position - before or after built-in help
	* @param {(string | Function)} text - string to add, or a function returning a string
	* @return {Command} `this` command for chaining
	*/
	addHelpText(position, text) {
		const allowedValues = [
			"beforeAll",
			"before",
			"after",
			"afterAll"
		];
		if (!allowedValues.includes(position)) throw new Error(`Unexpected value for position to addHelpText.
Expecting one of '${allowedValues.join("', '")}'`);
		const helpEvent = `${position}Help`;
		this.on(helpEvent, (context) => {
			let helpStr;
			if (typeof text === "function") helpStr = text({
				error: context.error,
				command: context.command
			});
			else helpStr = text;
			if (helpStr) context.write(`${helpStr}\n`);
		});
		return this;
	}
	/**
	* Output help information if help flags specified
	*
	* @param {Array} args - array of options to search for help flags
	* @private
	*/
	_outputHelpIfRequested(args) {
		const helpOption = this._getHelpOption();
		if (helpOption && args.find((arg) => helpOption.is(arg))) {
			this.outputHelp();
			this._exit(0, "commander.helpDisplayed", "(outputHelp)");
		}
	}
};
/**
* Scan arguments and increment port number for inspect calls (to avoid conflicts when spawning new command).
*
* @param {string[]} args - array of arguments from node.execArgv
* @returns {string[]}
* @private
*/
function incrementNodeInspectorPort(args) {
	return args.map((arg) => {
		if (!arg.startsWith("--inspect")) return arg;
		let debugOption;
		let debugHost = "127.0.0.1";
		let debugPort = "9229";
		let match;
		if ((match = arg.match(/^(--inspect(-brk|-wait)?)$/)) !== null) debugOption = match[1];
		else if ((match = arg.match(/^(--inspect(-brk|-port|-wait)?)=(\[[^\]]+\]|[^:]+)$/)) !== null) {
			debugOption = match[1];
			if (/^\d+$/.test(match[3])) debugPort = match[3];
			else debugHost = match[3];
		} else if ((match = arg.match(/^(--inspect(-brk|-port|-wait)?)=(\[[^\]]+\]|[^:]+):(\d+)$/)) !== null) {
			debugOption = match[1];
			debugHost = match[3];
			debugPort = match[4];
		}
		if (debugOption && debugPort !== "0") return `${debugOption}=${debugHost}:${parseInt(debugPort) + 1}`;
		return arg;
	});
}
/**
* Exported for using from tests, not otherwise used outside this file.
*
* @returns {boolean | undefined}
* @package
*/
function useColor() {
	if (process$1.env.NO_COLOR || process$1.env.FORCE_COLOR === "0" || process$1.env.FORCE_COLOR === "false") return false;
	if (process$1.env.FORCE_COLOR || process$1.env.CLICOLOR_FORCE !== void 0) return true;
}
new Command();
// ../../node_modules/.pnpm/cyber-mux@0.14.0/node_modules/cyber-mux/dist/exec-748946b7.mjs
const nodeExec$1 = (cmd, args) => {
	try {
		const out = execFileSync(cmd, args, {
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"pipe"
			]
		}).trim();
		nodeExec$1.lastError = void 0;
		return out;
	} catch (err) {
		const stderr = err.stderr;
		nodeExec$1.lastError = String(stderr ?? "").trim() || void 0;
		return null;
	}
};
/**
* A failure message carrying the runner's reason for it, when there is one. The backend's own words
* verbatim — never a paraphrase, and never a guess: a refused split may be a region too small, or a
* server that is simply gone, and only the backend knows which.
*/
function withReason(exec, message) {
	return exec.lastError ? `${message} — ${exec.lastError}` : message;
}
// ../../node_modules/.pnpm/cyber-agentkit@2.29.0/node_modules/cyber-agentkit/dist/registry-read-BBAGRx9u.js
const isOne = (value) => value === "1";
const isSet = (value) => value !== "";
const claudeCode = {
	name: "CLAUDECODE",
	matches: isOne,
	description: "Claude Code sets CLAUDECODE=1 in subprocesses it spawns; IDE extensions also set it in integrated terminals",
	research: "E-CC-D1"
};
const rules = [
	{
		harness: "claude-code",
		all: [claudeCode, {
			name: "CLAUDE_CODE_CHILD_SESSION",
			matches: isOne,
			description: "Claude Code sets CLAUDE_CODE_CHILD_SESSION=1 for tool, hook, and status line subprocesses",
			research: "E-CC-D3"
		}]
	},
	{
		harness: "claude-code",
		all: [claudeCode, {
			name: "CLAUDE_CODE_SESSION_ID",
			matches: isSet,
			description: "Claude Code sets CLAUDE_CODE_SESSION_ID in tool, hook, and stdio MCP server subprocesses",
			research: "E-CC-D6"
		}]
	},
	{
		harness: "grok",
		all: [{
			name: "GROK_AGENT",
			matches: isOne,
			description: "Grok Build sets GROK_AGENT=1 on agent shell commands; the same name is also a user-set agent-profile selector, so only the value 1 counts",
			research: "E-GROK-D1"
		}]
	},
	{
		harness: "grok",
		all: [{
			name: "GROK_HOOK_EVENT",
			matches: isSet,
			description: "Grok Build sets GROK_HOOK_EVENT for hook commands",
			research: "E-GROK-D4"
		}, {
			name: "GROK_WORKSPACE_ROOT",
			matches: isSet,
			description: "Grok Build sets GROK_WORKSPACE_ROOT for hook commands",
			research: "E-GROK-D4"
		}]
	},
	{
		harness: "cursor",
		all: [{
			name: "CURSOR_AGENT",
			matches: isOne,
			description: "Cursor sets CURSOR_AGENT=1 on terminal commands its agent runs",
			research: "E-CUR-D1"
		}],
		none: [{
			name: "GROK_AGENT",
			matches: isOne,
			description: "Grok Build also sets CURSOR_AGENT=1; GROK_AGENT=1 means the process is grok",
			research: "E-GROK-D2"
		}]
	},
	{
		harness: "cursor",
		all: [{
			name: "CURSOR_VERSION",
			matches: isSet,
			description: "Cursor sets CURSOR_VERSION for hook commands",
			research: "E-CUR-D10"
		}, {
			name: "CURSOR_PROJECT_DIR",
			matches: isSet,
			description: "Cursor sets CURSOR_PROJECT_DIR for hook commands",
			research: "E-CUR-D10"
		}],
		none: [{
			name: "GROK_HOOK_EVENT",
			matches: isSet,
			description: "Grok Build injects CURSOR_VERSION and CURSOR_PROJECT_DIR on Cursor-compat hooks; GROK_HOOK_EVENT means the process is grok",
			research: "E-GROK-D5"
		}, {
			name: "GROK_AGENT",
			matches: isOne,
			description: "Grok Build also sets CURSOR_AGENT=1; GROK_AGENT=1 means the process is grok",
			research: "E-GROK-D2"
		}]
	},
	{
		harness: "codex",
		all: [{
			name: "CODEX_THREAD_ID",
			matches: isSet,
			description: "Codex injects CODEX_THREAD_ID into shell tool commands, even under a restrictive shell env policy",
			research: "E-CODEX-D2"
		}]
	},
	{
		harness: "copilot-cli",
		all: [{
			name: "COPILOT_CLI",
			matches: isOne,
			description: "Copilot CLI sets COPILOT_CLI=1 in its subprocesses",
			research: "E-COPILOT-D1"
		}]
	},
	{
		harness: "copilot-cli",
		all: [{
			name: "COPILOT_AGENT_SESSION_ID",
			matches: isSet,
			description: "Copilot CLI passes COPILOT_AGENT_SESSION_ID to shell commands and MCP servers",
			research: "E-COPILOT-D2"
		}]
	},
	{
		harness: "copilot-cli",
		all: [{
			name: "COPILOT_PLUGIN_ROOT",
			matches: isSet,
			description: "Copilot CLI passes COPILOT_PLUGIN_ROOT to plugin hooks",
			research: "E-COPILOT-D6"
		}]
	},
	{
		harness: "opencode",
		all: [{
			name: "OPENCODE",
			matches: isOne,
			description: "OpenCode sets OPENCODE=1 for shell tool commands and MCP servers; Kilo Code, its fork, sets it too",
			research: "E-OC-D1"
		}, {
			name: "OPENCODE_PID",
			matches: isSet,
			description: "OpenCode sets OPENCODE_PID for shell tool commands and MCP servers; Kilo Code sets KILO_PID instead",
			research: "E-OC-D2"
		}]
	},
	{
		harness: "kilo",
		all: [{
			name: "KILO",
			matches: isOne,
			description: "Kilo Code sets KILO=1 for shell tool commands and MCP servers",
			research: "E-KILO-D2"
		}, {
			name: "KILO_PID",
			matches: isSet,
			description: "Kilo Code sets KILO_PID for shell tool commands and MCP servers",
			research: "E-KILO-D1"
		}]
	},
	{
		harness: "gemini-cli",
		all: [{
			name: "GEMINI_CLI",
			matches: isOne,
			description: "Gemini CLI sets GEMINI_CLI=1 for shell tool commands and MCP stdio servers",
			research: "E-GEM-D1"
		}]
	},
	{
		harness: "qwen-code",
		all: [{
			name: "QWEN_CODE",
			matches: isOne,
			description: "Qwen Code sets QWEN_CODE=1 for shell tool commands, not for MCP servers or hooks",
			research: "E-QWEN-D1"
		}]
	},
	{
		harness: "vscode-copilot",
		all: [{
			name: "COPILOT_AGENT",
			matches: isOne,
			description: "VS Code 1.121+ sets COPILOT_AGENT=1 on terminals its Copilot agent runs commands in",
			research: "E-VSC-D1"
		}]
	},
	{
		harness: "cline",
		all: [{
			name: "CLINE_ACTIVE",
			matches: (value) => value === "true",
			description: "Cline's VS Code extension sets CLINE_ACTIVE=true on the terminals it creates; the Cline CLI does not",
			research: "E-CLINE-D1"
		}]
	},
	{
		harness: "crush",
		all: [{
			name: "CRUSH",
			matches: isOne,
			description: "Crush sets CRUSH=1 for bash tool and hook commands, not for MCP servers",
			research: "E-CRUSH-D1"
		}]
	},
	{
		harness: "openhands",
		all: [{
			name: "AI_AGENT",
			matches: (value) => value === "openhands",
			description: "OpenHands (SDK 1.40.1 and later) sets AI_AGENT=openhands for terminal tool and hook commands when AI_AGENT is unset; other vendors use the name with other values",
			research: "E-OH-D1"
		}]
	},
	{
		harness: "openhands",
		all: [{
			name: "OPENHANDS_EVENT_TYPE",
			matches: isSet,
			description: "OpenHands sets OPENHANDS_EVENT_TYPE for hook commands",
			research: "E-OH-D4"
		}, {
			name: "OPENHANDS_PROJECT_DIR",
			matches: isSet,
			description: "OpenHands sets OPENHANDS_PROJECT_DIR for hook commands",
			research: "E-OH-D4"
		}]
	},
	{
		harness: "augment",
		all: [{
			name: "AUGMENT_HOOK_EVENT",
			matches: isSet,
			description: "The Auggie CLI sets AUGMENT_HOOK_EVENT for hook commands; its shell commands carry no marker",
			research: "E-AUG-D3"
		}, {
			name: "AUGMENT_PROJECT_DIR",
			matches: isSet,
			description: "The Auggie CLI sets AUGMENT_PROJECT_DIR for hook commands",
			research: "E-AUG-D3"
		}]
	}
];
/**
* Detect which AI agent harness this process is running under, from its environment.
*
* Reports `unknown` rather than guessing: when no rule matches, and when rules for more than one
* harness match.
*/
function detectHarness$1(options = {}) {
	const env = options.env ?? process.env;
	const evidence = [];
	const candidates = [];
	for (const rule of rules) {
		const found = rule.all.filter((signal) => {
			const value = env[signal.name];
			return value !== void 0 && signal.matches(value);
		});
		for (const signal of found) if (!evidence.some((e) => e.harness === rule.harness && e.signal === signal.name)) evidence.push({
			harness: rule.harness,
			signal: signal.name,
			description: signal.description,
			research: signal.research
		});
		const blocked = (rule.none ?? []).some((signal) => {
			const value = env[signal.name];
			return value !== void 0 && signal.matches(value);
		});
		if (found.length === rule.all.length && !blocked && !candidates.includes(rule.harness)) candidates.push(rule.harness);
	}
	return {
		harness: candidates.length === 1 ? candidates[0] : "unknown",
		evidence,
		candidates
	};
}
new Set("a an and are as at be by can do does for from has have how in into is it its of on or that the their this to what when which with without".split(" "));
/** The repository that holds the registry, its branch, and the folder of entries in it. */
const interfaceRegistry = {
	owner: "cyber-uni",
	repo: "cyber-agentkit",
	branch: "main",
	folder: "registry/interfaces"
};
interfaceRegistry.folder;
/** The web page of one registry folder. */
function registryFolderUrl(folder) {
	return `https://github.com/${interfaceRegistry.owner}/${interfaceRegistry.repo}/tree/${interfaceRegistry.branch}/${folder}`;
}
registryFolderUrl(interfaceRegistry.folder);
registryFolderUrl({
	folder: "registry/capabilities",
	noun: "capability reference",
	short: "capability reference",
	counted: ["system", "systems"],
	branch: "register-capabilities"
}.folder);
const harnessIds = [
	"claude-code",
	"cursor",
	"grok",
	"codex",
	"copilot-cli",
	"opencode",
	"kilo",
	"gemini-cli",
	"qwen-code",
	"vscode-copilot",
	"cline",
	"crush",
	"openhands",
	"augment"
];
[
	{
		extension: ".json",
		format: "json"
	},
	{
		extension: ".yaml",
		format: "yaml"
	},
	{
		extension: ".yml",
		format: "yaml"
	},
	{
		extension: ".toml",
		format: "toml"
	},
	{
		extension: ".txt",
		format: "txt"
	}
].map(({ extension }) => extension);
// ../../node_modules/.pnpm/cyber-agentkit@2.29.0/node_modules/cyber-agentkit/dist/index.js
const claudeUsage = {
	event: "result",
	tokens: "usage",
	costUsd: "total_cost_usd",
	accumulate: "last"
};
const qwenUsage = {
	event: "result",
	tokens: "usage",
	accumulate: "last"
};
const unverified = "has a documented one-shot mode, but its flags were not read directly from a vendor page, so they are not encoded";
/**
* How to run a harness non-interactively on one prompt: the command, how to choose the model and
* permission mode, the output formats and where usage appears in them, the transcript location,
* and the exit codes.
*
* Returns `supported: false` for Copilot in VS Code, which documents no headless mode (E-VSC-H1).
* Returns `supported: 'unknown'` for OpenCode, Kilo Code, Cline, Crush, OpenHands, and the Auggie
* CLI: each has a one-shot mode, but the research read it only through a summarizing fetch or from
* source (E-OC-H1, E-KILO-H1, E-CLINE-H1, E-CRUSH-H1, E-OH-H1, E-AUG-H1). Grok Build's `grok -p` is
* supported (E-GROK-H1).
*/
function headlessInvocation(harness) {
	switch (harness) {
		case "claude-code": return {
			harness,
			supported: true,
			executable: "claude",
			oneShot: ["-p"],
			modelFlag: "--model",
			modelTiers: {
				low: "haiku",
				small: "haiku",
				mid: "sonnet",
				top: "opus",
				research: ["E-CC-H13"]
			},
			permission: {
				flag: "--permission-mode",
				values: [
					"acceptEdits",
					"auto",
					"bypassPermissions",
					"manual",
					"dontAsk",
					"plan"
				],
				unattended: ["--permission-mode", "bypassPermissions"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: claudeUsage
				},
				{
					name: "stream-json",
					args: [
						"--output-format",
						"stream-json",
						"--verbose"
					],
					usage: claudeUsage
				}
			],
			transcript: {
				path: "~/.claude/projects/<project>/<session-id>.jsonl",
				baseDirEnv: "CLAUDE_CONFIG_DIR",
				disable: ["--no-session-persistence"]
			},
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 143,
				meaning: "terminated by SIGTERM"
			}],
			isolation: {
				configDir: {
					env: "CLAUDE_CONFIG_DIR",
					default: "~/.claude"
				},
				projectSkills: ".claude/skills",
				projectInstructions: "CLAUDE.md",
				pluginFlag: "--plugin-dir",
				login: {
					store: "separate",
					env: "CLAUDE_SECURESTORAGE_CONFIG_DIR",
					keychainOn: ["darwin"],
					passEnv: ["ANTHROPIC_API_KEY", "CLAUDE_CODE_OAUTH_TOKEN"],
					status: ["auth", "status"]
				},
				env: {
					BASH_DEFAULT_TIMEOUT_MS: "30000",
					BASH_MAX_TIMEOUT_MS: "120000",
					CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: "1",
					ENABLE_CLAUDEAI_MCP_SERVERS: "false",
					CLAUDE_BASH_MAINTAIN_PROJECT_WORKING_DIR: "1"
				},
				containment: {
					settings: "claude-code",
					fileTools: {
						Read: "read",
						Glob: "read",
						Grep: "read",
						Write: "write",
						Edit: "write",
						MultiEdit: "write",
						NotebookEdit: "write"
					},
					mountPoints: {
						files: [
							".mcp.json",
							".claude/launch.json",
							".claude/scheduled_tasks.json",
							".claude/loop.md",
							".claude/settings.json",
							".claude/settings.local.json"
						],
						folders: [
							".claude/workflows",
							".claude/routines",
							".claude/output-styles",
							".claude/skills",
							".claude/commands",
							".claude/agents",
							".claude/hooks"
						]
					},
					research: ["E-CC-D15", "E-CC-D20"]
				},
				slashCommandRecord: {
					folder: "projects",
					text: "<command-name>/<command></command-name>",
					research: ["E-CC-H14"]
				},
				subagents: {
					tool: "Agent",
					research: ["E-CC-H15"]
				},
				research: [
					"E-CC-D7",
					"E-CC-D11",
					"E-CC-D12",
					"E-CC-D13",
					"E-CC-D14",
					"E-CC-D16",
					"E-CC-D17",
					"E-CC-L1",
					"E-CC-H7",
					"E-CC-I1"
				]
			},
			research: [
				"E-CC-H1",
				"E-CC-H2",
				"E-CC-H3",
				"E-CC-H4",
				"E-CC-H5",
				"E-CC-H6"
			]
		};
		case "codex": return {
			harness,
			supported: true,
			executable: "codex",
			oneShot: ["exec"],
			modelFlag: "--model",
			permission: {
				flag: "--sandbox",
				values: [
					"read-only",
					"workspace-write",
					"danger-full-access"
				],
				unattended: ["--dangerously-bypass-approvals-and-sandbox"]
			},
			outputFormats: [{
				name: "text",
				args: []
			}, {
				name: "jsonl",
				args: ["--json"],
				usage: {
					event: "turn.completed",
					tokens: "usage",
					accumulate: "sum"
				}
			}],
			transcript: {
				path: "~/.codex/sessions/<yyyy>/<mm>/<dd>/rollout-<timestamp>-<thread-id>.jsonl",
				baseDirEnv: "CODEX_HOME",
				disable: ["--ephemeral"]
			},
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 1,
				meaning: "the run reported a fatal error, or the prompt or options were invalid"
			}],
			isolation: {
				configDir: {
					env: "CODEX_HOME",
					default: "~/.codex"
				},
				projectSkills: ".agents/skills",
				projectInstructions: "AGENTS.md",
				login: {
					store: "config-dir",
					args: ["--ignore-user-config", "--ignore-rules"],
					passEnv: ["OPENAI_API_KEY", "CODEX_API_KEY"]
				},
				leaks: "the global AGENTS.md in the Codex config folder (`$CODEX_HOME/AGENTS.md`)",
				subagents: {
					always: true,
					research: ["E-CODEX-H8"]
				},
				research: [
					"E-CODEX-D8",
					"E-CODEX-L1",
					"E-CODEX-H6",
					"E-CODEX-H7",
					"E-CODEX-I1"
				]
			},
			research: [
				"E-CODEX-H1",
				"E-CODEX-H2",
				"E-CODEX-H3",
				"E-CODEX-H4",
				"E-CODEX-H5"
			]
		};
		case "copilot-cli": return {
			harness,
			supported: true,
			executable: "copilot",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				values: [],
				unattended: ["--allow-all"]
			},
			outputFormats: [{
				name: "text",
				args: []
			}, {
				name: "json",
				args: ["--output-format", "json"]
			}],
			transcript: {
				path: "~/.copilot/session-state/<session-id>/events.jsonl",
				baseDirEnv: "COPILOT_HOME"
			},
			exitCodes: [],
			research: [
				"E-COPILOT-H1",
				"E-COPILOT-H2",
				"E-COPILOT-H3"
			]
		};
		case "cursor": return {
			harness,
			supported: true,
			executable: "cursor-agent",
			oneShot: ["-p"],
			modelFlag: "--model",
			permission: {
				values: [],
				unattended: ["--force"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"]
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"]
				}
			],
			exitCodes: [{
				code: 0,
				meaning: "success"
			}, {
				code: 1,
				meaning: "failure"
			}],
			research: [
				"E-CUR-H1",
				"E-CUR-H2",
				"E-CUR-H3"
			]
		};
		case "grok": return {
			harness,
			supported: true,
			executable: "grok",
			oneShot: ["-p"],
			modelFlag: "--model",
			permission: {
				flag: "--permission-mode",
				values: [
					"default",
					"acceptEdits",
					"auto",
					"dontAsk",
					"bypassPermissions",
					"plan"
				],
				unattended: ["--permission-mode", "bypassPermissions"]
			},
			outputFormats: [
				{
					name: "plain",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"]
				},
				{
					name: "streaming-json",
					args: ["--output-format", "streaming-json"]
				},
				{
					name: "streaming-messages-json",
					args: ["--output-format", "streaming-messages-json"]
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"]
				}
			],
			exitCodes: [],
			research: ["E-GROK-H1"]
		};
		case "gemini-cli": return {
			harness,
			supported: true,
			executable: "gemini",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				flag: "--approval-mode",
				values: [
					"default",
					"auto_edit",
					"yolo",
					"plan"
				],
				unattended: ["--approval-mode", "yolo"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: {
						tokens: "stats",
						accumulate: "last"
					}
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"],
					usage: {
						event: "result",
						tokens: "stats",
						accumulate: "last"
					}
				}
			],
			transcript: { path: "~/.gemini/tmp/<project_hash>/chats/" },
			exitCodes: [
				{
					code: 0,
					meaning: "success"
				},
				{
					code: 1,
					meaning: "general error or API failure"
				},
				{
					code: 42,
					meaning: "input error: an invalid prompt or arguments"
				},
				{
					code: 53,
					meaning: "turn limit exceeded"
				}
			],
			research: [
				"E-GEM-H1",
				"E-GEM-H2",
				"E-GEM-H3"
			]
		};
		case "qwen-code": return {
			harness,
			supported: true,
			executable: "qwen",
			oneShot: [],
			promptFlag: "-p",
			modelFlag: "--model",
			permission: {
				flag: "--approval-mode",
				values: [
					"plan",
					"default",
					"auto-edit",
					"auto",
					"yolo"
				],
				unattended: ["--approval-mode", "yolo"]
			},
			outputFormats: [
				{
					name: "text",
					args: []
				},
				{
					name: "json",
					args: ["--output-format", "json"],
					usage: qwenUsage
				},
				{
					name: "stream-json",
					args: ["--output-format", "stream-json"],
					usage: qwenUsage
				}
			],
			transcript: { path: "~/.qwen/projects/<sanitized-cwd>/chats/" },
			exitCodes: [
				{
					code: 53,
					meaning: "turn limit exceeded"
				},
				{
					code: 55,
					meaning: "tool-call or wall-time budget exceeded"
				},
				{
					code: 130,
					meaning: "interrupted by SIGINT"
				}
			],
			research: ["E-QWEN-H1", "E-QWEN-H2"]
		};
		case "vscode-copilot": return {
			harness,
			supported: false,
			reason: "agent mode runs inside the editor; the docs point terminal use to the Copilot CLI",
			research: ["E-VSC-H1"]
		};
		case "opencode": return {
			harness,
			supported: "unknown",
			reason: `\`opencode run\` ${unverified}`,
			research: ["E-OC-H1"]
		};
		case "kilo": return {
			harness,
			supported: "unknown",
			reason: `\`kilo run\` ${unverified}`,
			research: ["E-KILO-H1"]
		};
		case "cline": return {
			harness,
			supported: "unknown",
			reason: `the Cline CLI ${unverified}`,
			research: ["E-CLINE-H1"]
		};
		case "crush": return {
			harness,
			supported: "unknown",
			reason: `\`crush run\` ${unverified}`,
			research: ["E-CRUSH-H1"]
		};
		case "openhands": return {
			harness,
			supported: "unknown",
			reason: `\`openhands --headless\` ${unverified}`,
			research: ["E-OH-H1"]
		};
		case "augment": return {
			harness,
			supported: "unknown",
			reason: `\`auggie --print\` ${unverified}`,
			research: ["E-AUG-H1"]
		};
	}
}
function isExecutable(path, platform) {
	try {
		if (!statSync(path).isFile()) return false;
		if (platform !== "win32") accessSync(path, constants.X_OK);
		return true;
	} catch {
		return false;
	}
}
/** True when two PATH hits are the same inode (Grok's `cursor-agent` alias of `grok`, E-GROK-N1). */
function sameFile(left, right) {
	try {
		const a = statSync(realpathSync(left));
		const b = statSync(realpathSync(right));
		return a.dev === b.dev && a.ino === b.ino;
	} catch {
		return false;
	}
}
/**
* The harnesses installed on this machine: those whose verified headless executable (R9) is on `PATH`
* (`.research/harness-detection/conclusion.md`, R11). The executable is not run.
*
* A harness with no verified command is never reported. That includes the Cursor IDE without `cursor-agent`
* and Copilot in VS Code: every other signal for them, such as a `cursor` or `code` command or an app,
* user-data, or extension folder, was checked and rejected (E-CUR-N1, E-CUR-N2, E-VSC-N1–N5). `agent` on
* `PATH` is not accepted (E-GROK-N3). A `cursor-agent` that is the same file as `grok` is Grok's installer
* alias, not Cursor (E-GROK-N1).
*/
function installedHarnesses({ env = process.env, platform = process.platform } = {}) {
	const windows = platform === "win32";
	const dirs = (env["PATH"] ?? env["Path"] ?? "").split(windows ? win32.delimiter : posix.delimiter).filter(Boolean);
	const extensions = windows ? (env["PATHEXT"] || ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean) : [""];
	const found = [];
	for (const harness of harnessIds) {
		const invocation = headlessInvocation(harness);
		if (invocation.supported !== true) continue;
		const { executable, research } = invocation;
		const path = dirs.flatMap((dir) => extensions.map((ext) => join(dir, `${executable}${ext}`))).find((candidate) => isExecutable(candidate, platform));
		if (path) found.push({
			harness,
			executable,
			path,
			evidence: [path],
			research
		});
	}
	const grok = found.find((entry) => entry.harness === "grok");
	return grok === void 0 ? found : found.filter((entry) => entry.harness !== "cursor" || !sameFile(entry.path, grok.path));
}
/** A section id: a letter, then letters, digits, and hyphens. */
const idGrammar = "[A-Za-z][A-Za-z0-9-]*";
/**
* An entry id (instruction-model K13, R59): it starts with a letter, and `.` joins parts that are not empty, so `UC7.1` is
* valid, and `UC.`, `.UC`, `a..b`, and `7.1` are not.
*/
const entryIdGrammar = "[A-Za-z][A-Za-z0-9-]*(?:\\.[A-Za-z0-9-]+)*";
const name = idGrammar;
/**
* A namespace is a plugin's name, which may hold ASCII letters, digits, `_`, and `-`, and `.` between non-empty parts
* (Codex's `validate_plugin_segment`, E-CODEX-P8). It never holds `:`, `/`, or whitespace.
*/
const namespacePattern = "[A-Za-z0-9_-]+(?:\\.[A-Za-z0-9_-]+)*";
new RegExp(`^(?:${namespacePattern}:)?(?:${name}/)*${entryIdGrammar}$`);
new RegExp(`^(?:(${namespacePattern}):)?(${idGrammar})$`);
new RegExp(`^(?:(${namespacePattern}):)?(${entryIdGrammar})$`);
/**
* The indentation `.editorconfig` gives a file: `'\t'`, a run of spaces, or `undefined` when no section that matches
* the file sets one. It reads every `.editorconfig` from the file's folder up to the one marked `root = true`, the
* nearer file and the later section winning.
*/
function editorconfigIndent(path) {
	const found = [];
	for (let dir = dirname(path);; dir = dirname(dir)) {
		const file = join(dir, ".editorconfig");
		if (existsSync(file)) {
			const parsed = parseEditorconfig(readFileSync(file, "utf8"));
			found.unshift({
				dir,
				sections: parsed.sections
			});
			if (parsed.root) break;
		}
		if (dirname(dir) === dir) break;
	}
	const properties = {};
	for (const { dir, sections } of found) {
		const target = relative(dir, path).split(sep).join("/");
		for (const section of sections) if (matches(section.pattern, target)) Object.assign(properties, section.properties);
	}
	const style = properties["indent_style"];
	const size = properties["indent_size"];
	if (style === "tab" || style === void 0 && size === "tab") return "	";
	const width = Number(size === "tab" ? properties["tab_width"] : size);
	if (style === "space") return " ".repeat(Number.isInteger(width) && width > 0 ? width : 2);
	if (style === void 0 && Number.isInteger(width) && width > 0) return " ".repeat(width);
}
function parseEditorconfig(text) {
	let root = false;
	const sections = [];
	let current;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		if (!line || line.startsWith("#") || line.startsWith(";")) continue;
		const header = /^\[(.*)\]$/.exec(line);
		if (header) {
			current = {
				pattern: header[1],
				properties: {}
			};
			sections.push(current);
			continue;
		}
		const pair = /^([^=:]+)[=:](.*)$/.exec(line);
		if (!pair) continue;
		const key = pair[1].trim().toLowerCase();
		const value = pair[2].trim().toLowerCase();
		if (current) current.properties[key] = value;
		else if (key === "root") root = value === "true";
	}
	return {
		root,
		sections
	};
}
/** Whether an EditorConfig section glob matches `target`, a `/`-separated path relative to the `.editorconfig`. */
function matches(pattern, target) {
	const anchored = pattern.includes("/");
	const source = globSource(pattern.replace(/^\//, ""));
	return new RegExp(anchored ? `^${source}$` : `^(?:.*/)?${source}$`).test(target);
}
function globSource(glob) {
	let out = "";
	let braces = 0;
	for (let index = 0; index < glob.length; index++) {
		const char = glob[index];
		if (char === "*") {
			if (glob[index + 1] === "*") {
				if (glob[index + 2] === "/") {
					out += "(?:.*/)?";
					index += 2;
				} else {
					out += ".*";
					index += 1;
				}
			} else out += "[^/]*";
		} else if (char === "?") out += "[^/]";
		else if (char === "{") {
			braces++;
			out += "(?:";
		} else if (char === "}" && braces) {
			braces--;
			out += ")";
		} else if (char === "," && braces) out += "|";
		else if (char === "[" && glob.indexOf("]", index) > index) {
			const end = glob.indexOf("]", index);
			out += `[${glob.slice(index + 1, end).replace(/^!/, "^").replace(/\\/g, "\\\\")}]`;
			index = end;
		} else out += char.replace(/[.+^$()|[\]\\]/g, "\\$&");
	}
	return out + ")".repeat(braces);
}
const configFiles = [
	["biome", [
		"biome.json",
		"biome.jsonc",
		".biome.json",
		".biome.jsonc"
	]],
	["prettier", [
		".prettierrc",
		".prettierrc.json",
		".prettierrc.json5",
		".prettierrc.yaml",
		".prettierrc.yml",
		".prettierrc.toml",
		".prettierrc.js",
		".prettierrc.cjs",
		".prettierrc.mjs",
		".prettierrc.ts",
		".prettierrc.cts",
		".prettierrc.mts",
		"prettier.config.js",
		"prettier.config.cjs",
		"prettier.config.mjs",
		"prettier.config.ts",
		"prettier.config.cts",
		"prettier.config.mts"
	]],
	["dprint", [
		"dprint.json",
		".dprint.json",
		"dprint.jsonc",
		".dprint.jsonc"
	]]
];
/**
* The formatter whose configuration is nearest to `path`, searching its folder and each folder above it up to the
* repository root (the folder that holds `.git`). In one folder, Biome comes before Prettier and Prettier before dprint.
* A `package.json` with a `prettier` key counts as a Prettier configuration.
*/
function findFormatterConfig(path) {
	for (let dir = dirname(path);; dir = dirname(dir)) {
		for (const [formatter, names] of configFiles) {
			const name = names.find((candidate) => existsSync(join(dir, candidate)));
			if (name) return {
				formatter,
				dir,
				file: join(dir, name)
			};
		}
		const pkg = join(dir, "package.json");
		if (existsSync(pkg) && declaresPrettier(pkg)) return {
			formatter: "prettier",
			dir,
			file: pkg
		};
		if (existsSync(join(dir, ".git")) || dirname(dir) === dir) return void 0;
	}
}
function declaresPrettier(file) {
	try {
		const value = JSON.parse(readFileSync(file, "utf8"));
		return typeof value === "object" && value !== null && "prettier" in value;
	} catch {
		return false;
	}
}
/**
* Runs the configured formatter on `path` in place, from the folder of its configuration, so it applies that
* configuration and its exclusions: a file the configuration excludes is left as it is. The formatter is the one in a
* `node_modules/.bin` folder at or above the configuration, else the one on `PATH`.
*/
function formatInPlace(config, path) {
	const command = findCommand(config.formatter, config.dir);
	if (!command) return { status: "not-installed" };
	const target = relative(config.dir, path);
	const args = config.formatter === "biome" ? [
		"format",
		"--write",
		"--no-errors-on-unmatched",
		target
	] : config.formatter === "prettier" ? ["--write", target] : [
		"fmt",
		"--allow-no-files",
		target
	];
	const windows = process.platform === "win32";
	const run = spawnSync(windows ? `"${command}"` : command, windows ? args.map((arg) => `"${arg}"`) : args, {
		cwd: config.dir,
		encoding: "utf8",
		shell: windows,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		],
		timeout: 6e4
	});
	if (run.error) return run.error.code === "ENOENT" ? { status: "not-installed" } : {
		status: "failed",
		message: run.error.message
	};
	if (run.status === 0) return { status: "formatted" };
	return {
		status: "failed",
		message: firstProblem(`${run.stderr}\n${run.stdout}`) ?? `exit code ${run.status}`
	};
}
function findCommand(formatter, from) {
	const names = process.platform === "win32" ? [
		`${formatter}.cmd`,
		`${formatter}.exe`,
		formatter
	] : [formatter];
	const dirs = [];
	for (let dir = from;; dir = dirname(dir)) {
		dirs.push(join(dir, "node_modules", ".bin"));
		if (dirname(dir) === dir) break;
	}
	dirs.push(...(process.env["PATH"] ?? "").split(delimiter).filter(Boolean));
	for (const dir of dirs) {
		const found = names.map((name) => join(dir, name)).find((candidate) => existsSync(candidate));
		if (found) return found;
	}
}
/** The first line of a formatter's output that reports an error, else its first non-blank line. */
function firstProblem(output) {
	const lines = output.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
	return lines.find((line) => /error|×|✖|\[error\]/i.test(line)) ?? lines[0];
}
/**
* Writes `value` as JSON to `path` the way the repository's own formatter would, so the file passes its format check
* as written. It writes `value` with the indentation `.editorconfig` gives the file, else tabs, ending with a newline.
* Then, when Biome, Prettier, or dprint is configured for the file, it runs that formatter on the file in place, which
* applies the repository's settings and leaves a file its configuration excludes as written.
*
* It never fails for the formatter: when the formatter is configured but not installed, or errors, the file keeps the
* text written before it ran, and a warning says so. It creates the file's folder when missing, and throws only when
* `value` has no JSON form or the file cannot be written.
*/
function writeJsonFile(path, value, options = {}) {
	const absolute = resolve(path);
	const warnings = [];
	const warn = (message) => {
		warnings.push(message);
		(options.onWarning ?? ((text) => console.warn(`warning: ${text}`)))(message);
	};
	const json = JSON.stringify(value, null, editorconfigIndent(absolute) ?? "	");
	if (json === void 0) throw new TypeError(`${absolute}: the value has no JSON form`);
	const text = `${json}\n`;
	mkdirSync(dirname(absolute), { recursive: true });
	writeFileSync(absolute, text);
	const config = findFormatterConfig(absolute);
	if (!config) return {
		path: absolute,
		formatter: void 0,
		warnings
	};
	const outcome = formatInPlace(config, absolute);
	if (outcome.status === "formatted") return {
		path: absolute,
		formatter: config.formatter,
		warnings
	};
	if (outcome.status === "not-installed") warn(`${config.file} configures ${config.formatter}, which is not installed; ${absolute} is written unformatted`);
	else {
		writeFileSync(absolute, text);
		warn(`${config.formatter} could not format ${absolute} (${outcome.message}); it is written unformatted`);
	}
	return {
		path: absolute,
		formatter: void 0,
		warnings
	};
}
// ../../node_modules/.pnpm/cyber-mux@0.14.0/node_modules/cyber-mux/dist/backend-b1389f98.mjs
const KNOWN_MUX = [
	"tmux",
	"rmux",
	"herdr",
	"wezterm",
	"zellij",
	"cmux",
	"otty",
	"screen",
	"none"
];
function isKnownMux(v) {
	return v != null && KNOWN_MUX.includes(v);
}
/**
* The single source of the mux → per-pane-env-var mapping. tmux exports `$TMUX_PANE`; herdr exports
* `$HERDR_PANE_ID` (both in the same `wX:pY`-style namespace); WezTerm exports `$WEZTERM_PANE` in
* every pane (its own bare-integer id) — per the issue that requested that backend (#47), the same
* fast-path extension `$TMUX_PANE`/`$HERDR_PANE_ID` already get; Zellij exports `$ZELLIJ_PANE_ID` in
* every terminal pane (its own `terminal_N`/bare-`N` id) — per the issue that requested this backend
* (#46); cmux exports `$CMUX_SURFACE_ID` in every terminal (its surface ref, e.g. `surface:7`) — per
* the issue that requested this backend (#48); otty exports `$OTTY_PANE_ID` in every pane, which is
* also its only "inside otty" signal, so it doubles as the ancestry fallback's hint the way
* `$WEZTERM_PANE` does. screen carries no per-pane env var. Both the ancestry
* probe and the `currentPane` self-identity helper read the pane through this table so the two never
* diverge on which env var a given mux uses.
*
* **rmux is the one entry whose ORDER against another matters**, and the reason is not cosmetic: an
* rmux pane exports `$RMUX_PANE` AND `$TMUX_PANE`, both holding the same `%N` id, because rmux
* reimplements the tmux command language and keeps tmux's env contract for anything that reads it
* (probed live on rmux 0.10.0 — a pane's env carried `RMUX=<socket>,<pid>,<session>`,
* `RMUX_PANE=%1`, `TMUX=<the same triple>`, `TMUX_PANE=%1`, `TERM_PROGRAM=rmux`). So `$TMUX_PANE`
* is NOT evidence of tmux, and every read that walks this table must ask rmux BEFORE tmux, or an
* rmux session self-identifies as tmux and gets driven with the wrong binary. The table itself is
* unordered — `currentPane` and `discoverByAncestry` below each carry the ordering, and each says so.
*/
const PANE_ENV = {
	tmux: (env) => env["TMUX_PANE"],
	rmux: (env) => env["RMUX_PANE"],
	herdr: (env) => env["HERDR_PANE_ID"],
	wezterm: (env) => env["WEZTERM_PANE"],
	zellij: (env) => env["ZELLIJ_PANE_ID"],
	cmux: (env) => env["CMUX_SURFACE_ID"],
	otty: (env) => env["OTTY_PANE_ID"]
};
/**
* Resolve THIS session's own pane from env alone (no `ps` walk): the `$CYBER_MUX_PANE` fast-path a
* spawn propagates → `$RMUX_PANE` (rmux) → `$TMUX_PANE` (tmux) → `$HERDR_PANE_ID` (herdr) →
* `$WEZTERM_PANE` (wezterm) → `$ZELLIJ_PANE_ID` (zellij) → `$CMUX_SURFACE_ID` (cmux) →
* `$OTTY_PANE_ID` (otty). Returns the pane tagged with its multiplexer, or undefined when the
* session is in no pane-carrying multiplexer. This is the mux-agnostic self-identity key.
*
* **rmux is asked before tmux, and that order is load-bearing** — an rmux pane sets `$TMUX_PANE`
* too (see `PANE_ENV`), so the tmux question is not a question rmux answers `no` to. The reverse
* order would report every rmux pane as tmux and hand `resolveMuxAdapter` the wrong binary.
*/
function currentPane(env) {
	if (env["CYBER_MUX_PANE"]) return {
		mux: env["CYBER_MUX"] === "rmux" ? "rmux" : env["CYBER_MUX"] === "herdr" ? "herdr" : env["CYBER_MUX"] === "wezterm" ? "wezterm" : env["CYBER_MUX"] === "zellij" ? "zellij" : env["CYBER_MUX"] === "cmux" ? "cmux" : env["CYBER_MUX"] === "otty" ? "otty" : "tmux",
		pane: env["CYBER_MUX_PANE"]
	};
	const rmux = PANE_ENV.rmux(env);
	if (rmux) return {
		mux: "rmux",
		pane: rmux
	};
	const tmux = PANE_ENV.tmux(env);
	if (tmux) return {
		mux: "tmux",
		pane: tmux
	};
	const herdr = PANE_ENV.herdr(env);
	if (herdr) return {
		mux: "herdr",
		pane: herdr
	};
	const wezterm = PANE_ENV.wezterm(env);
	if (wezterm) return {
		mux: "wezterm",
		pane: wezterm
	};
	const zellij = PANE_ENV.zellij(env);
	if (zellij) return {
		mux: "zellij",
		pane: zellij
	};
	const cmux = PANE_ENV.cmux(env);
	if (cmux) return {
		mux: "cmux",
		pane: cmux
	};
	const otty = PANE_ENV.otty(env);
	if (otty) return {
		mux: "otty",
		pane: otty
	};
}
/**
* Two-mode multiplexer detection.
*
* Fast-path: `$CYBER_MUX` (tmux | rmux | herdr | wezterm | zellij | cmux | otty | screen | none) is
* trusted outright — this also serves as an OVERRIDE (`=none` forces no-mux even inside a real
* multiplexer).
* `$CYBER_MUX_PANE` carries the pane id alongside it. Detection RECOGNIZES `screen` (so an override
* pinning it, or a real screen ancestor, is reported truthfully rather than silently ignored), but
* `screen` is not a drivable backend — `resolveMuxAdapter` rejects it with a reason. Recognition is
* not support.
*
* Discovery (else): walk the process ancestry from `$$` via `ps -o ppid=,comm= -p <pid>`, since the
* tool's own shell may not be the human's pane. `$RMUX`/`$TMUX`/`$HERDR_ENV` are NOT trusted alone —
* they are used only as a fast-positive hint the ancestry walk falls back to when the walk itself is
* inconclusive (e.g. `ps` unavailable), never as a substitute for it.
*/
function probeMultiplexer(exec, env, opts = {}) {
	const prefix = opts.envPrefix ?? "CYBER_MUX";
	const override = env[prefix];
	const pane = env[`${prefix}_PANE`];
	if (isKnownMux(override)) return {
		mux: override,
		...pane ? { pane } : {},
		via: "env"
	};
	if (opts.discover === false) return {
		mux: "none",
		via: "ancestry"
	};
	return discoverByAncestry(exec, env);
}
const MUX_COMM = [
	{
		re: /^tmux(:|$)/,
		mux: "tmux"
	},
	{
		re: /^rmux(-daemon|-server)?(:|$)/,
		mux: "rmux"
	},
	{
		re: /^herdr(:|$)/,
		mux: "herdr"
	},
	{
		re: /^wezterm(-gui|-mux-server)?(:|$)/,
		mux: "wezterm"
	},
	{
		re: /^zellij(:|$)/,
		mux: "zellij"
	},
	{
		re: /^screen(:|$)/,
		mux: "screen"
	}
];
/** Narrows a `Mux` to a `PaneMux` by ASKING `PANE_ENV`, so membership has exactly one definition. */
function isPaneMux(mux) {
	return Object.hasOwn(PANE_ENV, mux);
}
/**
* The per-pane env var for a mux, via the shared `PANE_ENV` table; undefined for screen/none.
*
* The guard is "does `PANE_ENV` have a row for this mux?", NOT a second hand-written list of the
* muxes that have one. The hand-written list is what #169 was: `otty` had a `PANE_ENV` row and a
* `discoverByAncestry` hint, but was missing from the list here, so an ancestry-discovered otty
* session reported no pane while `$OTTY_PANE_ID` sat in its env, readable. `screen` and `none` still
* answer undefined — now because they are genuinely absent from the table, which is the same reason
* they were meant to answer undefined before.
*/
function paneFor(mux, env) {
	return isPaneMux(mux) ? PANE_ENV[mux](env) : void 0;
}
/**
* An ancestry-discovered probe, OMITTING `pane` when the mux carries none — never carrying it as an
* explicit `undefined`, so `MuxProbe.pane` stays an absent-or-present field (the same conditional
* shape the `$CYBER_MUX_PANE` fast-path uses above).
*/
function ancestryProbe(mux, env) {
	const pane = paneFor(mux, env);
	return {
		mux,
		...pane !== void 0 ? { pane } : {},
		via: "ancestry"
	};
}
const MAX_ANCESTORS = 32;
function walkAncestry(exec, env) {
	let pid = process.pid;
	const seen = /* @__PURE__ */ new Set();
	for (let i = 0; i < MAX_ANCESTORS; i++) {
		if (seen.has(pid)) break;
		seen.add(pid);
		const line = exec("ps", [
			"-o",
			"ppid=,comm=",
			"-p",
			String(pid)
		]);
		if (!line) break;
		const trimmed = line.trim();
		const spaceIdx = trimmed.indexOf(" ");
		const ppidStr = spaceIdx === -1 ? trimmed : trimmed.slice(0, spaceIdx);
		const comm = spaceIdx === -1 ? "" : trimmed.slice(spaceIdx + 1).trim();
		const ppid = Number.parseInt(ppidStr, 10);
		for (const entry of MUX_COMM) if (entry.re.test(comm)) return ancestryProbe(entry.mux, env);
		if (!Number.isFinite(ppid) || ppid <= 1) break;
		pid = ppid;
	}
}
function discoverByAncestry(exec, env) {
	const found = walkAncestry(exec, env);
	if (found) return found;
	if (env["RMUX"]) return ancestryProbe("rmux", env);
	if (env["TMUX"]) return ancestryProbe("tmux", env);
	if (env["HERDR_ENV"]) return ancestryProbe("herdr", env);
	if (env["WEZTERM_PANE"]) return ancestryProbe("wezterm", env);
	if (env["ZELLIJ"]) return ancestryProbe("zellij", env);
	if (env["CMUX_WORKSPACE_ID"]) return ancestryProbe("cmux", env);
	if (env["OTTY_PANE_ID"]) return ancestryProbe("otty", env);
	return {
		mux: "none",
		via: "ancestry"
	};
}
/**
* Where the history lives: `$CYBER_MUX_STATE_DIR/jumps.json`, else `~/.agents/cyber-mux/jumps.json`.
* A state file of its own, kept apart from any settings file a person edits.
*/
function jumpStatePath(env) {
	return join(env["CYBER_MUX_STATE_DIR"] || join(homedir(), ".agents", "cyber-mux"), "jumps.json");
}
/**
* The history file on disk. A write goes to a temp file beside it and is renamed over it, so a reader
* never sees half a file and a crash mid-write leaves the old history whole.
*/
function nodeJumpStore(path) {
	return {
		read() {
			try {
				return readFileSync(path, "utf8");
			} catch {
				return null;
			}
		},
		write(contents) {
			mkdirSync(dirname(path), { recursive: true });
			const tmp = `${path}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`;
			writeFileSync(tmp, contents, "utf8");
			renameSync(tmp, path);
		}
	};
}
/**
* The server instance the caller's pane belongs to, read from the env its backend sets in every pane.
* tmux and rmux export `socket,pid,session` (`$TMUX`, `$RMUX`): the socket is the home and the pid is
* the run. zellij pane ids are per session, so the session is the home. wezterm's mux socket is the
* home. A backend whose panes carry no such var gets an empty instance: its links are still checked
* against the live panes on every read, but a restart that reuses a pane id is not detected.
*/
function jumpServer(mux, env) {
	const triple = (value) => {
		const [home = "", run = ""] = (value ?? "").split(",");
		return {
			mux,
			home,
			run
		};
	};
	if (mux === "tmux") return triple(env["TMUX"]);
	if (mux === "rmux") return triple(env["RMUX"]);
	if (mux === "zellij") return {
		mux,
		home: env["ZELLIJ_SESSION_NAME"] ?? "",
		run: ""
	};
	if (mux === "wezterm") return {
		mux,
		home: env["WEZTERM_UNIX_SOCKET"] ?? "",
		run: ""
	};
	return {
		mux,
		home: "",
		run: ""
	};
}
/** Parse the file, reading anything unreadable or of another shape as empty history — a broken file
* must never block a jump, and the next write replaces it. */
function load$1(store) {
	const raw = store.read();
	if (raw == null) return {
		version: 1,
		servers: []
	};
	try {
		const parsed = JSON.parse(raw);
		if (parsed.version !== 1 || !Array.isArray(parsed.servers)) return {
			version: 1,
			servers: []
		};
		return {
			version: 1,
			servers: parsed.servers.filter((s) => s != null && typeof s.mux === "string" && typeof s.home === "string" && typeof s.run === "string" && s.links != null && typeof s.links === "object")
		};
	} catch {
		return {
			version: 1,
			servers: []
		};
	}
}
function save(store, file) {
	store.write(`${JSON.stringify(file, null, "	")}\n`);
}
/** The history of `server`, after dropping any earlier run at the same home (S10). Creates it. */
function historyOf(file, server) {
	file.servers = file.servers.filter((s) => s.mux !== server.mux || s.home !== server.home || s.run === server.run);
	let history = file.servers.find((s) => s.mux === server.mux && s.home === server.home);
	if (!history) {
		history = {
			...server,
			links: {}
		};
		file.servers.push(history);
	}
	return history;
}
/**
* Record target ← the caller's pane. Records nothing when the caller is in no pane of `muxName`, or
* when it is the target itself (S6). The latest jump into a pane replaces the one before (S4, S11).
*/
function recordJump(muxName, target, ctx) {
	const self = currentPane(ctx.env);
	if (!self || self.mux !== muxName || self.pane === target.id) return;
	const file = load$1(ctx.store);
	historyOf(file, jumpServer(muxName, ctx.env)).links[target.id] = {
		from: self.pane,
		at: (ctx.now ?? Date.now)()
	};
	save(ctx.store, file);
}
/**
* Set (or clear) the one-shot marker for a move about to be made. It is written BEFORE the backend
* focus, because a focus-change hook can fire the moment the view moves: with the marker already in
* place, the hook's `recordOnly` finds it whether it runs before or after this process writes its own
* link, so the move is recorded once. Best-effort; returns whether the marker was written.
*/
function markMove(muxName, marker, ctx) {
	try {
		const file = load$1(ctx.store);
		const history = historyOf(file, jumpServer(muxName, ctx.env));
		history.back = marker;
		if (marker == null && Object.keys(history.links).length === 0) file.servers = file.servers.filter((x) => x !== history);
		save(ctx.store, file);
		return true;
	} catch {
		return false;
	}
}
/** Each wrapped adapter's unwrapped original, so a focus can run without being recorded (back). */
const unwrapped = /* @__PURE__ */ new WeakMap();
/** The adapter's focus without the recording `withJumpHistory` adds. */
function rawFocus(adapter) {
	return (unwrapped.get(adapter) ?? adapter).focus;
}
/**
* Focus `target`, then record target ← the caller's pane. A failed focus records nothing. A failed
* write never fails the focus: the view already moved, and reporting failure would be false.
*/
function focusAndRecord(adapter, exec, target, ctx) {
	const self = currentPane(ctx.env);
	const marker = self && self.mux === adapter.name && self.pane !== target.id ? {
		from: self.pane,
		to: target.id
	} : void 0;
	const marked = marker != null && markMove(adapter.name, marker, ctx);
	try {
		rawFocus(adapter)(exec, target);
	} catch (err) {
		if (marked) markMove(adapter.name, void 0, ctx);
		throw err;
	}
	try {
		recordJump(adapter.name, target, ctx);
	} catch {}
}
/**
* Give an adapter a `focus` that records each jump, reading the caller's pane from `process.env` and
* writing `jumpStatePath(process.env)`. Every adapter the library exports is wrapped, so a host that
* calls `adapter.focus` directly (cyberlegion's `unit focus`) records with no change of its own.
*/
function withJumpHistory(adapter) {
	const original = unwrapped.get(adapter) ?? adapter;
	const wrapped = {
		...original,
		focus(exec, target) {
			const env = process.env;
			focusAndRecord(original, exec, target, {
				env,
				store: nodeJumpStore(jumpStatePath(env))
			});
		}
	};
	unwrapped.set(wrapped, original);
	return wrapped;
}
/**
* The launch-line fallbacks — the compensations for what a creating route could not set natively.
*
* Two things a caller can ask for may have no native flag on the verb that opens a pane: the env the
* pane starts with, and the directory it starts in. Both are then delivered the only way left, by
* composing them onto the command line the pane runs — an `env K=V` prefix, a `cd <dir> &&` prefix,
* or both. They compose in ONE order (`cd '/x' && env K=V cmd`, the env INSIDE the `&&`), because the
* other order sets the variables on `cd` and leaves the command without them.
*
* The routes that lose env are herdr's worktree `create`/`open` (0.7.4 answers `--env` with `unknown
* option`) and every cmux and otty creating verb. The routes that lose cwd are cmux's `new-pane` and
* otty's `tab new`. Each adapter's header records what it found; this module only composes.
*
* The env prefix is a LAST resort — the values land in `ps` output and the pane's shell history — and
* it only works when there IS a command to ride; with none, the honest outcome is to warn, never to
* drop silently. A `cd` needs no command to ride, so a route with a cwd and no launch still lands in
* the right directory.
*
* This lives in one module, called by every route that can lose either, so the rule cannot be wired
* on one and forgotten on another — and so the ordering the two must agree about is written once.
* Only a route that actually lost the native flag may call it: prefixing over a natively-set value
* would push it into `ps` and shell history on every route, the exact cost these prefixes exist to
* pay only when they must.
*/
/**
* Single-quote a value for a shell command line. Everything is literal inside single quotes, so the
* only escape needed is for a single quote itself: end the quoting, emit an escaped `'`, reopen.
* Without this a value carrying a space or a quote would split into extra words, or unbalance the
* line outright.
*/
function shellQuote$2(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
/** `env K=V …` with a trailing space, ready to prepend to a command line. Values are shell-quoted. */
function envPrefix(env) {
	return `env ${Object.entries(env).map(([key, value]) => `${key}=${shellQuote$2(value)}`).join(" ")} `;
}
/**
* Given the env a route could not carry and the command (if any) that would run in the opened pane,
* decide how env rides in. With a command, env is prefixed onto it and the pane carries the value;
* with none, env is dropped and the caller warns. No env (or an empty map) is `carried` unchanged, so
* a caller on the losing route can call this unconditionally and get the right command back.
*/
function envFallback(env, command) {
	if (env === void 0 || Object.keys(env).length === 0) return {
		kind: "carried",
		command
	};
	if (command === void 0) return {
		kind: "dropped",
		variables: Object.keys(env)
	};
	return {
		kind: "carried",
		command: `${envPrefix(env)}${command}`
	};
}
/**
* Compose whatever a creating route could not set natively onto the command line for its new pane.
*
* Pass `env` and `cwd` ONLY when this route genuinely has no native flag for them; a route that sent
* `--cwd` must not also send a `cd`, which would push into shell history a directory the pane is
* already in. A route that carried both natively can still call this with both omitted and get its
* `launch` back unchanged.
*
* The env prefix goes INSIDE the `cd`'s `&&`, never outside it: `env K=V cd '/x' && cmd` sets the
* variables on `cd` and leaves `cmd` without them, and it fails SILENTLY — the command still runs.
*/
function launchFallback(env, launch, cwd) {
	const carried = envFallback(env, launch);
	const command = carried.kind === "dropped" ? void 0 : carried.command;
	const composed = cwd ? cdPrefixed(cwd, command) : command;
	if (carried.kind === "dropped") return {
		kind: "dropped",
		variables: carried.variables,
		command: composed
	};
	return {
		kind: "carried",
		command: composed
	};
}
/** `cd <dir>` on its own, or chained ahead of the command that must run in that directory. */
function cdPrefixed(cwd, command) {
	const cd = `cd ${shellQuote$2(cwd)}`;
	return command === void 0 ? cd : `${cd} && ${command}`;
}
/**
* The floating-pane refusal — the `'pane:float'` placement's answer on a backend that has no
* floating-pane concept (wezterm, herdr).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam type is not a
* class: `mux.ts` is the CONTRACT and carries no runtime value, so putting the one class the
* contract's refusal needs there would make every consumer of the types import a value too. It is
* the core-surface parallel of `CaptureUnsupportedError` (`template-capture.ts`) and
* `AgentLifecycleUnsupportedError` (`agent.ts`), and it rides the `.` barrel rather than a subpath
* because the verb it refuses — `open` — is on the surface everybody gets.
*/
/**
* A floating pane asked of a backend that cannot open one (`open` with `at: 'pane:float'` on wezterm
* or herdr). A refusal, never a substitution: the nearest thing those backends could open is a tiled
* split, which takes a share of the region and resizes its other panes — exactly the property a float
* exists to avoid — so a caller would get back a pane whose id satisfies them and whose behavior does
* not. There is no truthful degrade, so there is no degrade.
*
* PORTABLE and exit-code-free by design, the exact mirror of `AgentLifecycleUnsupportedError`. The
* DECISION to refuse is the library's, made inside each adapter's `open` — the one place that sees
* both the backend and the requested placement. How the refusal SURFACES (the exit code, the fix
* hint, the exact sentence) is the CLI's, which catches this and re-raises its own
* `backend-unsupported` error. `backend` names the backend so a caller composes the message without
* re-deriving it; the terse `message` is a factual log line.
*/
var FloatingPanesUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot open a floating pane`);
		this.backend = backend;
		this.name = "FloatingPanesUnsupportedError";
	}
};
/**
* Refuse a `'pane:float'` open on the backend named — the single spelling of the refusal, called by
* every adapter that lacks the capability so the two cannot drift into two different messages.
*
* Takes the NAME rather than the adapter: it is called from inside `open`, where the adapter object is
* still being constructed on some backends, and the name is the only thing the error carries anyway.
*/
function refuseFloatingPane(backend) {
	throw new FloatingPanesUnsupportedError(backend);
}
/**
* Run `open` with the caller's focus put back where it was — the one spelling of the `'restored'`
* behavior, so the four adapters that need it cannot drift into four subtly different dances.
*
* `read` names the pane the caller is on and is called BEFORE anything moves, which is the only
* moment it is the answer we want. `restore` is the backend's own focus verb. Both are the
* adapter's, because "which pane is the client on" and "put the client there" are the two things no
* two multiplexers spell alike.
*
* **`read` answering `undefined` means the restore is skipped, not guessed.** A session no client
* has attached to reports exactly that: nothing was stolen, so nothing is put back, and inventing a
* focus move to a pane picked by heuristic would be worse than the theft it exists to undo — it
* would move a user who was never moved.
*
* **The restore runs even when `open` throws**, via `finally`. A half-finished open is exactly the
* case where a caller is least equipped to notice their view has moved, and the alternative — a
* focus move left standing only on the failure path — is the kind of state that gets found weeks
* later. The throw still propagates; only the focus is cleaned up.
*
* Returns whatever `open` returned, so it wraps an existing route without changing its shape.
*/
function restoringFocus(io, open) {
	const restoreTo = io.read();
	try {
		return open();
	} finally {
		if (restoreTo !== void 0) io.restore(restoreTo);
	}
}
/**
* The pane the sole attached client is on, read out of a listing — the `read` half of
* `restoringFocus` for a backend whose focus authority is a per-row `focused` flag rather than a
* client listing.
*
* Presence-checked field by field, for `isPaneFocused`'s reason: a row that carries no focus field
* has said nothing, and folding that into "not focused" would let this pick the WRONG pane to
* restore to. It answers `undefined` unless exactly one row claims focus — more than one claimant
* means the listing is reporting focus per layer rather than per client (zellij's `is_focused` does
* exactly that), and a restore aimed at a guess is a focus move the caller never asked for.
*/
function soleFocusedPane(rows, focused, id) {
	const claimants = rows.filter((r) => focused(r) === true);
	return claimants.length === 1 ? id(claimants[0]) : void 0;
}
/**
* The pane-relocation refusals — `movePane`'s and `breakPane`'s answer on a backend that cannot
* render them (zellij and otty for both, cmux for the move alone).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam refusal is:
* `mux.ts` is the CONTRACT and carries no runtime value, so putting the classes the contract's
* refusals need there would make every consumer of the types import a value too. It rides the `.`
* barrel beside `floating.ts`, `resize.ts` and `zoom.ts` because the verbs it refuses are core pane
* control, on the surface everybody gets.
*
* TWO errors and two capability reads rather than one of each, because these are two capabilities
* and one backend has exactly one of them: cmux can promote a surface into a space of its own
* (`break-pane`) and has nothing that puts one beside a NAMED pane on a NAMED side. A single
* `canRelocatePanes` would have to answer `false` there and lose the half cmux really has.
*/
/**
* A move asked of a backend that cannot put a pane beside another one. A refusal, never a
* substitution, for `PaneZoomUnsupportedError`'s reason: the nearest thing an incapable backend
* could do is open a NEW pane at the destination and tear the old one down, which loses the
* scrollback, the running process and the pane's identity — everything the caller was moving.
*
* The three refusers do NOT refuse for the same reason, and the distinction is kept in each
* adapter's own note rather than blurred here:
*
* - **zellij has no cross-container move at all.** Read off the pinned 0.45.0 binary's own command
*   inventory, not a docs page: `zellij action move-pane [-p <id>] [DIRECTION]` rotates a pane
*   WITHIN its tab, and no verb in `zellij action --help` names a destination tab or session.
* - **cmux has two container moves and neither is this one.** `move-surface --surface <s> --pane <p>`
*   moves a surface into another PANE CONTAINER, where it lands as a tab ordered by
*   `--before`/`--after`/`--index` — never beside a named pane on a named side; `split-off` /
*   `drag-surface-to-split --surface <s> <left|right|up|down>` splits a surface off inside its OWN
*   pane and takes no destination at all. cmux HAS moves; it has no destination this member can
*   render. (Source-read at `ae18c88`, never driven — see #128.)
* - **otty documents no move verb a program can drive.** Its CLI reference names `move` for the TAB
*   tier only, with no flag list anywhere in the 141-page corpus, and its pane relocation is
*   published as a mouse gesture ("drag a pane to the tab strip") and a right-click menu item. That
*   is `setPaneZoom`'s trap exactly.
*
* PORTABLE and exit-code-free by design, the exact mirror of `PaneZoomUnsupportedError`. The
* DECISION to refuse is the library's, made inside each adapter's `movePane` — the one place that
* sees the backend. How the refusal SURFACES (the exit code, the fix hint, the exact sentence) is
* the caller's.
*/
var PaneMoveUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot move a pane`);
		this.backend = backend;
		this.name = "PaneMoveUnsupportedError";
	}
};
/**
* A break-out asked of a backend that cannot promote a pane into a space of its own. Separate from
* `PaneMoveUnsupportedError` because the capabilities are separate — see the module note.
*
* Its two refusers, again for different reasons:
*
* - **zellij**, whose 0.45.0 command inventory carries no break verb under any spelling.
* - **otty**, whose only documented break-out is the GUI ("Move Tab to New Window" in the right-click
*   menu, and tearing a pane off by dragging it outside the window).
*/
var PaneBreakUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot break a pane out`);
		this.backend = backend;
		this.name = "PaneBreakUnsupportedError";
	}
};
/**
* Refuse a `movePane` on the backend named — the single spelling of the refusal, called by every
* adapter that lacks the capability so they cannot drift into three different messages.
*
* Takes the NAME rather than the adapter, for `refusePaneZoom`'s reason: it is called from inside an
* adapter method while the adapter object is still being constructed on some backends, and the name
* is the only thing the error carries anyway.
*/
function refusePaneMove(backend) {
	throw new PaneMoveUnsupportedError(backend);
}
/** Refuse a `breakPane` on the backend named — `refusePaneMove`'s twin, one member over. */
function refusePaneBreak(backend) {
	throw new PaneBreakUnsupportedError(backend);
}
/**
* The seam's own precondition on a wait pattern: EXACTLY ONE of `match`/`regex`, and a `regex` that
* compiles.
*
* Enforced here, at the seam, rather than per adapter, for `assertRatioInRange`'s reason — it is a
* universal property of what a wait pattern IS, true on every backend, not a per-backend policy. Both
* halves matter for portability in different ways: the one-of rule is refusable by herdr's CLI and by
* nothing at all on a polling backend, so leaving it to the backend would make the same call fail on
* one and silently pick a winner on another; and compiling the source turns a MALFORMED pattern into
* the same loud failure everywhere, instead of a herdr refusal on one backend and a poll that throws
* on its first read somewhere else.
*
* What it deliberately does NOT check is dialect: a pattern using ECMAScript-only syntax compiles here
* and is then herdr's own to accept or refuse (see `MuxWaitOptions.regex`). Validating against the
* intersection of two regex engines would mean shipping a third one.
*/
function assertWaitPattern(opts) {
	const hasMatch = opts.match != null;
	const hasRegex = opts.regex != null;
	if (hasMatch && hasRegex) throw new Error("wait pattern must be one of match or regex — got both");
	if (!hasMatch && !hasRegex) throw new Error("wait pattern must be one of match or regex — got neither");
	if (opts.match != null && opts.match === "") throw new Error("wait pattern match must not be empty");
	if (opts.regex != null) try {
		new RegExp(opts.regex);
	} catch (err) {
		throw new Error(`wait pattern regex is not a valid expression: ${opts.regex} — ${err.message}`);
	}
}
/**
* Whether `output` satisfies the pattern, and the single line to point at when it does.
*
* The match runs against the WHOLE snapshot, not line by line, so a regex that spans a newline still
* hits — that is why `matchedLine` is derived separately and left absent when no single line carries
* the match on its own. Pure, so the tricky half is testable with no multiplexer at all, exactly as
* `template-capture`'s geometry derivation is.
*/
function matchWaitPattern(output, opts) {
	assertWaitPattern(opts);
	const hit = (text) => opts.match != null ? text.includes(opts.match) : new RegExp(opts.regex).test(text);
	if (!hit(output)) return {
		matched: false,
		output
	};
	const line = output.split("\n").find(hit);
	return {
		matched: true,
		output,
		...line != null ? { matchedLine: line } : {}
	};
}
/**
* `waitForOutput` for a backend with NO native wait — poll its own `read` until the pattern matches or
* the deadline passes. tmux, WezTerm and Zellij all route their seam method straight through here, so
* the three share one cadence, one deadline rule and one liveness rule rather than three copies that
* can drift; herdr overrides it with its native primitive.
*
* **Reads first, sleeps second.** The snapshot on screen when the call arrives is searched before any
* sleeping, so a pattern already printed returns immediately — the seam's stated "existing output
* counts" rule, and the same order herdr's native wait documents for itself.
*
* **A gone pane throws instead of timing out**, which is `nudge`'s rule for the same reason: a dead
* pane and a quiet one both read back empty, so without the liveness probe every dead peer would be
* reported as a timeout — a shape the caller reads as "still working" — and the real cause would be
* buried. Probed BEFORE the first read (so a pane that was already gone fails at once rather than
* after the full timeout) and again after the deadline (so a pane that died mid-wait is not reported as
* one that merely stayed quiet). Never probed per poll: that would double every backend's query load
* for a fact that only changes the verdict at the end.
*/
async function pollForOutput(adapter, exec, target, opts) {
	assertWaitPattern(opts);
	const pollMs = opts.pollMs ?? 150;
	const now = opts.now ?? (() => Date.now());
	const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const readOpts = opts.lines != null ? { lines: opts.lines } : void 0;
	assertPaneLive(adapter, exec, target);
	const deadline = now() + opts.timeoutMs;
	let output = "";
	for (;;) {
		output = adapter.read(exec, target, readOpts).text;
		const result = matchWaitPattern(output, opts);
		if (result.matched) return result;
		if (now() >= deadline) break;
		await sleep(pollMs);
	}
	assertPaneLive(adapter, exec, target);
	return {
		matched: false,
		output
	};
}
/** The liveness probe both ends of a poll share, throwing `nudge`'s named failure rather than letting a
* dead pane be reported as a quiet one. */
function assertPaneLive(adapter, exec, target) {
	if (!adapter.paneExists(exec, target)) throw new Error(`wait failed: pane ${target.id} no longer exists — the pane is gone, not quiet.`);
}
/**
* The pane-zoom refusal — `setPaneZoom`'s answer on a backend that cannot render an absolute zoom
* (cmux, otty).
*
* Its own module rather than a member of `mux.ts` for the reason every other seam refusal is:
* `mux.ts` is the CONTRACT and carries no runtime value, so putting the one class the contract's
* refusal needs there would make every consumer of the types import a value too. It rides the `.`
* barrel beside `floating.ts` and `resize.ts` because the verb it refuses is core pane control, on
* the surface everybody gets.
*/
/**
* A zoom asked of a backend that cannot render one. A refusal, never a substitution: the nearest
* thing an incapable backend could do is resize the pane to fill its region, which permanently
* resizes the siblings and leaves no state to restore — so the caller would get back a pane that
* satisfies "big" and violates everything else they assumed. There is no truthful degrade, so there
* is no degrade.
*
* The two refusers do NOT refuse for the same reason, and the distinction is kept in each adapter's
* own note rather than blurred here:
*
* - **cmux has no pane-zoom verb at all.** Read from cmux's Swift source at HEAD `ae18c88`, not from
*   a live binary: no zoom/maximize verb in `CLI/cmux.swift` or `CMUXCLI+CommandSuggestions.swift`,
*   and the control socket's nine pane methods (`pane.break` `pane.create` `pane.focus` `pane.join`
*   `pane.last` `pane.list` `pane.resize` `pane.surfaces` `pane.swap`) carry no `pane.zoom`. The
*   capability exists only as a GUI keybinding (`ShortcutAction.toggleSplitZoom`, ⌘⇧↩), which is
*   exactly why `isPaneZoomed` answers `undefined` there rather than `false`. Its tmux-compat
*   `resize-pane` shim is the trap this refusal exists to avoid: `-Z` is not in its `boolFlags`, an
*   unrecognized short flag is pushed into `positional` rather than erroring, and the resize dispatch
*   has no final `else` — so `cmux resize-pane -Z -t <pane>` resolves the pane, does nothing, and
*   exits 0. Upstream PR #353 would add the verb and is still unmerged.
* - **otty has the verb and does not document how to drive it.** `otty pane zoom` is named once on
*   docs.otty.sh/reference/cli ("Panes additionally have `split`…, `zoom`, `resize`, …") with no flag
*   list, no example, and no `--on`/`--off`/`--toggle` anywhere on the page; its sibling verbs
*   `split` and `resize` DO get their flags spelled out in that same sentence. Nothing in the docs
*   reports zoom state back either, so neither half of an absolute set can be rendered: not the
*   write, whose vocabulary is unknown, and not the read the write would have to be guarded by. A
*   blind toggle is precisely what `setPaneZoom` refuses to be. One `otty pane zoom --help` on a
*   machine with otty settles it — see issue #128 for the missing real-boundary suite.
*
* PORTABLE and exit-code-free by design, the exact mirror of `FloatingPanesUnsupportedError` and
* `PaneResizeUnsupportedError`. The DECISION to refuse is the library's, made inside each adapter's
* `setPaneZoom` — the one place that sees the backend. How the refusal SURFACES (the exit code, the
* fix hint, the exact sentence) is the caller's. `backend` names the backend so a caller composes the
* message without re-deriving it; the terse `message` is a factual log line.
*/
var PaneZoomUnsupportedError = class extends Error {
	backend;
	constructor(backend) {
		super(`${backend} cannot zoom a pane`);
		this.backend = backend;
		this.name = "PaneZoomUnsupportedError";
	}
};
/**
* Refuse a `setPaneZoom` on the backend named — the single spelling of the refusal, called by every
* adapter that lacks the capability so the two cannot drift into two different messages.
*
* Takes the NAME rather than the adapter, for `refuseFloatingPane`'s reason: it is called from inside
* an adapter method while the adapter object is still being constructed on some backends, and the
* name is the only thing the error carries anyway.
*/
function refusePaneZoom(backend) {
	throw new PaneZoomUnsupportedError(backend);
}
/**
* cmux backend — detected via `$CMUX_WORKSPACE_ID`. Drives cmux's CLI through `cmux <verb> …`
* (https://cmux.com/docs/api), the same synchronous-CLI shape tmux, herdr, wezterm, and zellij
* already give `Exec`.
*
* cmux is a Ghostty-based macOS terminal with vertical tabs and notifications for AI coding agents.
* Its hierarchy is Window → Workspace → Pane → Surface. A **Surface** is the terminal unit (a tab
* within a pane), which maps to cyber-mux's `LivePane`. The env variable `$CMUX_SURFACE_ID` carries
* the caller's surface identity — analogous to `$TMUX_PANE` or `$WEZTERM_PANE`.
*
* Probed from cmux's own Swift source (`manaflow-ai/cmux`, read at commit `71eb616d`) — the CLI's
* argument parser (`CLI/cmux.swift`), its own verb inventory
* (`CLI/CMUXCLI+CommandSuggestions.swift`), the server-side payload builders under
* `Packages/macOS/CmuxControlSocket/`, and `docs/cli-contract.md`. cmux is not installed in this
* sandbox (it is macOS-GUI-only), so nothing here carries the "verified against a live binary"
* claim `mux.tmux.ts`/`mux.herdr.ts` make; it makes the same honest disclaimer `mux.wezterm.ts` and
* `mux.zellij.ts` do, and issue #128 tracks the missing real-boundary suite that would settle it.
* A source read is materially stronger than the docs read this file used to rest on, and it is
* still not a verification.
*
* Prefer the source over https://cmux.com/docs/api when they disagree: that page documents 27 of
* cmux's 162 top-level commands and never claimed to be an inventory, so absence from it is not
* evidence a verb does not exist. That misreading is what issue #132 was originally filed on.
*
* Real capability shape that fell out of the probe:
*
* - **Surface is the terminal unit, not Pane.** cmux's "pane" holds multiple "surfaces" (tabs). The
*   terminal a command runs in is a surface, so `CMUX_SURFACE_ID` is the self-identity env var and
*   `LivePane.id` carries a surface id. `--at tab` maps to `cmux new-surface` (a new tab in the
*   current pane); `--at pane:*` maps to `cmux new-pane` (a split, which creates a pane with one
*   surface).
* - **Workspace is a real tier.** `cmux workspace create` creates a genuinely separate workspace,
*   reported as `OpenedPane.workspace`.
* - **And there is a real tier ABOVE it.** `workspace-group` groups multiple top-level WORKSPACES into
*   a named, collapsible sidebar section. This is the tier `MuxOpenOptions.workspaceGroup` targets, and
*   it is why `group` is NOT the no-op this header used to justify: the old reasoning ("cmux's workspace
*   tier already groups every surface in it, so there is nothing to add") is sound for Pane → Surface
*   and simply does not reach the tier the flag is about. See `group` for the mapping.
* - **Grouping OPENS a workspace, once per group id.** `workspace-group create` always mints a brand-new
*   ANCHOR workspace for the group, so the first `group` call for a given id adds a visible workspace to
*   the user's sidebar that the caller did not ask for. That is a real deviation from the seam's "as
*   read-only in its side effects as `rename`, it opens nothing", declared here rather than hidden: the
*   alternative was the silent drop this replaced, and cmux offers no membership-only create. It does
*   NOT steal focus (`selectAnchor: false`), and later calls for the same id open nothing.
* - **Env is native at the WORKSPACE tier only, and is not adopted yet.** `workspace create` takes
*   `--env KEY=VALUE` (repeatable) and `--env-file <path>` (`cmux.swift:10429`,
*   `parseWorkspaceEnvOptions`), and `docs/cli-contract.md` says that env is inherited by every pane,
*   surface and split created later in the workspace. `new-surface` and `new-pane` take no env flag
*   at all. This header used to claim "no `--env` on any route", which was wrong. Every route still
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride): swapping a WORKING compensation for a native flag
*   changes behavior on source-only evidence, which is the half of issue #132 held for someone with
*   a Mac. The false claim is corrected here; the capability stays unclaimed until it is verified.
* - **Splits CANNOT be sized.** `new-pane` accepts only `--type --direction --url --profile
*   --placement --focus --workspace --window` (`cmux.swift:7263-7291`) — there is no `--size`, and it
*   validates no unknown flag, so the `--size` this adapter used to send was accepted and ignored.
*   The only sizing verb is `resize-pane`, which is cell-based rather than fractional and so cannot
*   render a `ratio` either. `canSizeSplits` is therefore omitted, zellij's answer exactly, and a
*   `ratio` is dropped to cmux's own even split.
* - **`new-pane` takes no `--cwd` either** — the same silent ignore, and the asymmetry is real:
*   `new-surface` DOES take `--cwd` (an alias of `--working-directory`, run through `resolvePath`,
*   `cmux.swift:7299`) and so does `workspace create`, so only the `pane:*` route loses it. Dropping
*   the flag alone would open the split in the wrong directory silently, so the route compensates the
*   way `envFallback` does: a `cd <dir>` that rides the launch command, or is sent alone when there is
*   none. That is a shell-level cd, not a native cwd — it lands in the surface's shell history, and it
*   only means anything in a shell surface.
* - **The listing verb is `list-panels`, not `list-panes`.** `list-panes` (`pane.list`) reports PANES
*   — `{"panes":[…]}`, one row per geometric container, carrying surface ids as flat arrays and no
*   title. `list-panels` (`surface.list`) reports SURFACES — `{"surfaces":[…]}` with per-row `ref`,
*   `title`, `type`, `focused`, `pane_ref`, `selected_in_pane` (`ControlCommandCoordinator+Surface.swift:150-186`)
*   — which is the tier `LivePane` maps to here. Note the key names: the id is `ref` (`surface_ref` is
*   the spelling in CREATION payloads, not list rows) and focus is `focused`, not `is_focused`.
* - **No live cwd anywhere in the listing.** The nearest field is `requested_working_directory`, on
*   terminal surfaces only, and it is the directory requested at CREATION — reporting it as
*   `LivePane.cwd` would become a quiet lie the moment the user `cd`s. So `cwd` is absent from a cmux
*   pane listing, and the `lookup-listing-reports-cwd` scenario no longer carries a cmux row.
* - **`new-pane` has no split-TARGET flag.** It splits the focused pane (or the biggest space); the
*   `--workspace` flag specifies which workspace, but not which pane within it. So `from` — which
*   pane a `pane:*` split lands beside — is honored by FOCUSING that surface first, the sole way to
*   choose the split target. That is a real focus move, and the honest cost of getting the RIGHT
*   pane split.
* - **No pane zoom at any CLI or socket layer.** cmux binds "Toggle Pane Zoom" to ⌘⇧↩ in the GUI and
*   exposes it nowhere a program can reach: no zoom verb in the CLI, no `pane.zoom` among the socket's
*   nine pane methods, and no zoom field in the pane listing. `setPaneZoom` refuses BY NAME and
*   `isPaneZoomed` answers `undefined` (never `false` — the user can zoom by hand). The tmux-compat
*   `resize-pane -Z` is the trap: it parses, does nothing, and exits 0. See `setPaneZoom`.
* - **No pane geometry adapter.** Neither `list-panes` nor `list-panels` reports position, so `regions`
*   (`describeRegion`/`describeWorkspace`) is not implementable. `template save` refuses on cmux by
*   naming the backend, the same optional-absence it handles for wezterm.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux, wezterm, and
*   zellij — this backend never binds a worktree to a workspace; callers fall back to plain git plus
*   `open()`.
* - **Naming is a TAB rename, and cmux's tab IS its surface.** `rename-surface` and `rename-pane`,
*   which this adapter used to run, appear nowhere in cmux — not in the dispatch, not in the help
*   text, not in `topLevelCommandNames`. The real verb is `rename-tab --surface <id> --title <text>`
*   (`cmux.swift:6985` → `runRenameTab` `:11541`), a documented alias for `tab-action --action
*   rename`, whose `--surface` is itself an alias for `--tab` and which accepts a `tab:<n>` or
*   `surface:<n>` handle. **No pane rename exists at any layer** — the only rename verbs cmux has are
*   `rename-tab`, `rename-window`, `rename-workspace`, and the socket API has no `pane.rename`,
*   because a cmux pane is a geometric container with no name to set. So the `pane` tier retargets
*   the pane's surface rather than refusing; see `rename`.
* - **A workspace is created by `workspace create`, not `new-workspace`.** Both reach the same
*   `workspace.create` method, but `new-workspace` hardcodes `honorJSONOutput: false`
*   (`cmux.swift:7155`) and the JSON print is gated on it (`:10491`), so `cmux --json new-workspace`
*   prints the human line `OK workspace:3` and never JSON — the adapter parsed `{}` out of it and
*   threw on every call. The namespaced `workspace create` (`:11166`) honors `--json` and answers
*   `{window_*, workspace_*, surface_*}` (`TerminalController+WorkspaceCreate.swift:156-198`). It also
*   takes `--name`, so a workspace is NAMED AT BIRTH here rather than renamed afterwards.
*   The payload carries **no `pane_ref`**, so a workspace open reports its own surface as
*   `OpenedPane.tab` — which `group`'s lookup resolves, since it accepts either handle kind.
* - **Closing an explicit surface needs its workspace.** With `--surface` given, `close-surface`
*   resolves the surface *within* a workspace and throws "close-surface requires --workspace or
*   --window with explicit --surface" when it has neither (`cmux.swift:7360-7377`). It falls back to
*   `$CMUX_WORKSPACE_ID` first (`:7351`), so the flagless form this adapter used to send works
*   whenever the caller is itself inside cmux — and fails for a library caller with no cmux env, and
*   resolves against the WRONG workspace for a surface outside the caller's own. `teardown` now names
*   the workspace whenever the adapter is bound to one.
*/
function createCmuxAdapter(deps) {
	const adapter = {
		name: "cmux",
		/**
		* `canBreakPanes` alone, and the split between the two flags is cmux's whole contribution to the
		* shape of this member: it HAS a break-out (`break-pane` → `pane.break`, which detaches a surface
		* into its own workspace) and has nothing that puts a surface beside a NAMED pane on a NAMED
		* side, so `canMovePanes` is omitted and `movePane` refuses by name. One `canRelocatePanes` would
		* have had to answer `false` here and throw away the half cmux really does.
		*
		* Declared on a SOURCE read at `ae18c88`, never on a live drive — the caveat every capability in
		* this file carries, and the reason it is stated here rather than assumed from the pattern the
		* other adapters set, where these flags are backed by a driven binary.
		*/
		canBreakPanes: true,
		/**
		* `false`, and cmux needs BOTH halves to be true to say otherwise. No creating verb documents a
		* suppress-focus flag, so a new pane activates; and `new-pane` has no split-TARGET flag, so
		* `from` is honored by focusing that surface first (see the header and `open` below) — a focus
		* move made before the open even runs. Suppressing only one would still move the user, which
		* the seam's own wording rules out.
		*
		* Read off cmux's documented CLI, NOT verified against a live binary — no cmux on the machine
		* this was written on, matching the rest of this header.
		*/
		/**
		* `'restored'`. The old `false` rested on two claims and only one of them survived: "no creating
		* verb documents a suppress-focus flag" is wrong — every creating verb takes `--focus
		* <true|false>` and `applyFocusOption` defaults it to FALSE (issue #167, read from cmux's Swift
		* source, never driven) — while "`new-pane` has no split-TARGET flag, so `from` is honored by
		* focusing that surface first" still holds, and that move happens before the open even runs.
		*
		* So this cannot be `'preserved'` on the `from` path whatever `--focus` does, and issue #152
		* asked the question that resolves it: undo the move. The restore is what this declaration
		* promises, and it is correct under BOTH readings of the unverified flag — if the new pane does
		* not take focus, re-focusing the caller's own surface is a no-op; if it does, it is the fix.
		*
		* The `--focus false` flag itself is deliberately NOT passed here. That is #167's change, it
		* needs a Mac to confirm, and passing an unverified flag would trade a behavior that is right
		* either way for one that depends on being right about the source read.
		*
		* SOURCE-READ, not live: cmux is macOS-GUI-only and `live-backends` cannot exercise it (#128).
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			return restoringFocus({
				read: () => soleFocusedPane(listCmuxSurfaces(exec), (r) => r.focused, (r) => r.id),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const args = [
						"--json",
						"workspace",
						"create"
					];
					if (opts.cwd) args.push("--cwd", opts.cwd);
					if (opts.label) args.push("--name", opts.label);
					const out = exec("cmux", args);
					if (!out) throw new Error(withReason(exec, "cmux workspace create failed"));
					const parsed = parseCmuxOutput(out);
					if (!parsed.workspace_ref) throw new Error("cmux workspace create did not report the workspace ref");
					const surfaceId = parsed.surface_ref;
					if (!surfaceId) throw new Error("cmux workspace create did not report the initial surface ref");
					const opened = openedSurface(surfaceId, parsed.pane_ref, parsed.workspace_ref);
					if (opts.workspaceGroup != null) adapter.group(exec, { id: opened.tab }, opts.workspaceGroup);
					runLaunch$3(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const args = ["--json", "new-surface"];
					if (opts.within) args.push("--pane", opts.within);
					if (opts.cwd) args.push("--cwd", opts.cwd);
					const out = exec("cmux", args);
					if (!out) throw new Error(withReason(exec, "cmux new-surface failed"));
					const parsed = parseCmuxOutput(out);
					const surfaceId = parsed.surface_ref;
					if (!surfaceId) throw new Error("cmux new-surface did not report the surface ref");
					const opened = openedSurface(surfaceId, parsed.pane_ref, deps.workspace);
					if (opts.label) adapter.rename(exec, opened, "tab", opts.label);
					runLaunch$3(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (opts.from) adapter.focus(exec, opts.from);
				const out = exec("cmux", [
					"--json",
					"new-pane",
					"--direction",
					at === "pane:down" ? "down" : "right"
				]);
				if (!out) throw new Error(withReason(exec, "cmux new-pane failed"));
				const parsed = parseCmuxOutput(out);
				const surfaceId = parsed.surface_ref;
				if (!surfaceId) throw new Error("cmux new-pane did not report the surface ref");
				const opened = openedSurface(surfaceId, parsed.pane_ref, deps.workspace);
				if (opts.label) adapter.rename(exec, opened, "pane", opts.label);
				runLaunch$3(adapter, exec, opened, opts.env, opts.launch, opts.cwd);
				return opened;
			});
		},
		/**
		* One command for BOTH tiers, because cmux has one nameable space here: the surface.
		*
		* `rename-surface`/`rename-pane`, which this used to run, do not exist — no dispatch, no help
		* text, no entry in the CLI's own verb inventory. `rename-tab` is the real verb, and cmux's tab
		* IS its surface (`--surface` is a documented alias for `--tab`, and `$CMUX_TAB_ID` aliases
		* `$CMUX_SURFACE_ID`). The `pane` tier retargets rather than refusing, per the seam's rule that
		* `rename` is REQUIRED: a cmux pane is a geometric container with no name at any layer, so the
		* truthful realization of "name this pane" is to name the surface the user actually reads.
		*
		* `target.id` may be either handle kind and this never parses one to find out — the seam addresses
		* the `tab` tier by `OpenedPane.tab`, which is a pane ref on a split and a surface ref on a
		* workspace open, and under `--id-format uuids` neither kind is distinguishable by shape anyway.
		* `resolveSurface` answers with the listing instead, which costs the one extra exec that buys a
		* rename that works on both.
		*/
		rename(exec, target, _tier, name) {
			const surface = resolveSurface(exec, target.id);
			if (!surface) throw new Error(withReason(exec, `cmux could not resolve a surface to rename for ${target.id}`));
			exec("cmux", [
				"rename-tab",
				"--surface",
				surface,
				"--title",
				name
			]);
		},
		group(exec, target, group) {
			const workspace = paneToWorkspace(exec, target.id);
			if (!workspace) throw new Error(withReason(exec, `cmux could not resolve the workspace holding ${target.id}`));
			const out = exec("cmux", [
				"--json",
				"workspace-group",
				"create",
				"--name",
				group,
				"--idempotency-key",
				group
			]);
			if (!out) throw new Error(withReason(exec, "cmux workspace-group create failed"));
			const groupRef = parseGroupRef(out);
			if (!groupRef) throw new Error("cmux workspace-group create did not report the group ref");
			exec("cmux", [
				"workspace-group",
				"add",
				"--group",
				groupRef,
				"--workspace",
				workspace
			]);
		},
		sendText(exec, target, text) {
			exec("cmux", [
				"send",
				"--surface",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			for (const key of keys) exec("cmux", [
				"send-key",
				"--surface",
				target.id,
				toCmuxKey(key)
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			const args = [
				"read-screen",
				"--surface",
				target.id
			];
			if (opts?.lines != null) args.push("--lines", String(opts.lines));
			return { text: exec("cmux", args) ?? "" };
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("cmux", [
				"focus-panel",
				"--panel",
				target.id
			]);
		},
		teardown(exec, target) {
			const args = [
				"close-surface",
				"--surface",
				target.id
			];
			if (deps.workspace) args.push("--workspace", deps.workspace);
			exec("cmux", args);
		},
		paneExists(exec, target) {
			return listCmuxSurfaces(exec).some((s) => s.id === target.id);
		},
		isPaneFocused(exec, target) {
			const found = listCmuxSurfaces(exec).find((s) => s.id === target.id);
			if (!found) return void 0;
			return typeof found.focused === "boolean" ? found.focused : void 0;
		},
		/**
		* REFUSED BY NAME — cmux has no pane-zoom verb, so there is nothing to drive and nothing
		* truthful to substitute. No `canZoomPanes` above is the declaration; this is the enforcement,
		* the same pairing `'pane:float'` uses.
		*
		* Read from cmux's Swift source at HEAD `ae18c88`, NOT from a live binary, which is this whole
		* file's standing disclaimer — but the read here is exhaustive rather than a failure to find
		* something. A case-insensitive scan of `CLI/` for `zoom|maximi[sz]e|fullscreen` returns only
		* `cmux canvas zoom` (viewport magnification) and `cmux browser zoom` (web page zoom); the flat
		* verb table in `CMUXCLI+CommandSuggestions.swift` carries thirteen `*-pane` verbs and no zoom;
		* and the control socket's pane methods are exactly nine (`pane.break` `pane.create`
		* `pane.focus` `pane.join` `pane.last` `pane.list` `pane.resize` `pane.surfaces` `pane.swap`),
		* with no `pane.zoom` at any layer. The capability exists only as a GUI keybinding
		* (`ShortcutAction.toggleSplitZoom`, ⌘⇧↩) and a command-palette entry, neither of which the
		* socket exposes. Upstream issue #351 asked for the CLI verb and was closed on the keybinding
		* alone; PR #353, which would add it, is still unmerged, and issue #2100 is still open.
		*
		* **Emulating it through the tmux-compat shim is the specific trap this refusal exists for.**
		* `cmux resize-pane -Z -t <pane>` looks like it should work and is a SILENT NO-OP: `-Z` is not
		* in that verb's `boolFlags`, `parseTmuxArguments` pushes an unrecognized short flag into
		* `positional` rather than erroring, and the resize dispatch chain has no final `else`. So it
		* resolves the pane, does nothing, and exits 0 — a green that zoomed nothing. Refusing by name
		* is the only answer that tells the caller the truth.
		*/
		setPaneZoom() {
			refusePaneZoom("cmux");
		},
		/**
		* `undefined` — cmux cannot be ASKED, which is not the same as "not zoomed", and the difference
		* is real here rather than pedantic: a user can zoom a pane with ⌘⇧↩ this instant and no cmux
		* CLI or socket call would report it. `paneListPayload` emits `id ref index focused surface_ids
		* surface_refs selected_surface_id selected_surface_ref surface_count pixel_frame columns rows
		* cell_width_px cell_height_px cell_width_points cell_height_points dock_scope` and no zoom key;
		* `window_zoomed_flag` appears nowhere in the CLI or socket sources (its only hits are
		* `RemoteTmuxWindowMirror*`, where cmux CONSUMES a remote tmux server's zoom state as a tmux
		* client rather than exposing its own).
		*
		* So this answers `undefined` on every surface, `isPaneFocused`'s wezterm shape — never `false`,
		* which would be a confident lie about a pane the user has zoomed by hand. Contrast
		* `LivePane.floating`, which IS `false` by construction on the backends that cannot float,
		* because those backends genuinely have only tiled panes.
		*/
		isPaneZoomed() {},
		/**
		* Refused BY NAME, and NOT because cmux cannot move a pane — it has two container moves, and
		* neither one takes this member's destination.
		*
		* - `move-surface --surface <s> --pane <p>` moves a surface into another PANE CONTAINER, where it
		*   lands as one of that container's TABS, ordered by `--before`/`--after`/`--index`. There is no
		*   side, because nothing is split: the destination pane keeps its geometry and gains a tab.
		* - `split-off` / `drag-surface-to-split --surface <s> <left|right|up|down>` DOES split, and takes
		*   no destination at all — it splits the surface off inside its own pane, wherever that is.
		*
		* So "beside pane X, on side S" is the one thing cmux's move verbs cannot spell between them.
		* Substituting either would satisfy the caller's id and violate the placement they asked for,
		* which is the trade `MuxAdapter.movePane` refuses. Read from cmux's Swift source at HEAD
		* `ae18c88` (`CLI/cmux.swift`, `CLI/CMUXCLI+MoveTabToNewWorkspace.swift`), never driven — the
		* standing caveat this whole header carries.
		*
		* RECHECK TRIGGER: a cmux verb that names a destination surface AND a split direction. #128 is
		* the missing real-boundary suite.
		*/
		movePane() {
			refusePaneMove("cmux");
		},
		/**
		* `break-pane --surface <id> --focus false` → the socket's `pane.break`, which detaches a surface
		* into a NEW WORKSPACE (`sourceWorkspace.detachSurface(...)` then
		* `tabManager.addWorkspace(fromDetachedSurface:)`, with rollback on failure) and answers
		* `{window_*, workspace_*, pane_*, surface_*}` — every id this member needs.
		*
		* **`at` collapses UPWARD here, the mirror of tmux's downward collapse, and the seam's own
		* `open` already makes both kinds.** A cmux surface IS a tab, so there is no "give this surface
		* its own tab" to ask for; `pane.break` is the only break cmux has, and it always lands the
		* surface alone in a fresh workspace — which satisfies `'tab'` by over-delivering rather than by
		* failing. The returned `OpenedPane` reports the new workspace, so a caller that asked for a tab
		* sees exactly where it landed rather than being told a comfortable lie.
		*
		* `--surface` is passed ALWAYS and that is load-bearing: with neither `--pane` nor `--surface`,
		* `pane.break` breaks out the FOCUSED surface — a silent wrong-pane break for any library caller
		* whose focus is not where it thinks. `--workspace` is the SOURCE context (it is what `--surface`
		* is resolved within, not a destination), so it rides only when this adapter is bound to one,
		* exactly as `teardown` sends it.
		*
		* `--focus false` is explicit even though cmux's own default is `false`: `runTmuxCompatCommand`
		* validates no unknown flag, so nothing here would report a typo, and the explicit value is what
		* makes the intent auditable.
		*
		* Read from cmux's Swift source at `ae18c88` — the CLI dispatch (`cmux.swift:27398`), the
		* coordinator (`ControlCommandCoordinator+Pane.swift`, the `.broken` case) and the app path —
		* and NEVER DRIVEN, like every other cmux member. That is why `canBreakPanes` is declared on a
		* source read and says so, rather than on the live evidence the other four capable backends
		* carry.
		*/
		breakPane(exec, target, at) {
			const args = [
				"--json",
				"break-pane",
				"--surface",
				target.id,
				"--focus",
				"false"
			];
			if (deps.workspace) args.push("--workspace", deps.workspace);
			const out = exec("cmux", args);
			if (!out) throw new Error(withReason(exec, `cmux could not break out surface ${target.id} into its own ${at}`));
			const parsed = parseCmuxOutput(out);
			if (!parsed.surface_ref) throw new Error("cmux break-pane did not report the surface ref");
			return openedSurface(parsed.surface_ref, parsed.pane_ref, parsed.workspace_ref);
		},
		listPanes(exec) {
			return listCmuxSurfaces(exec).map((s) => {
				const pane = {
					id: s.id,
					mux: "cmux",
					floating: false
				};
				if (s.title) pane.label = s.title;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
createCmuxAdapter({});
function parseCmuxOutput(out) {
	try {
		return JSON.parse(out);
	} catch {
		return {};
	}
}
/**
* The group ref `workspace-group create` reports, out of its `{ group, created }` envelope.
*
* `ref` first because cmux's DEFAULT `--id-format` is `refs`, which strips `id` from any object that
* carries a sibling `ref` — so under the plain `--json` this adapter sends, `workspace_group:N` is the
* only id present. `id` is read as a fallback rather than ignored: it is what an `--id-format uuids`
* or `both` response carries, and `workspace-group add --group` accepts either spelling.
*/
function parseGroupRef(out) {
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!parsed || typeof parsed !== "object") return void 0;
	const group = parsed.group;
	return group?.ref ?? group?.id;
}
/**
* The workspace holding a pane — the lookup `group` needs and no other member does.
*
* `cmux identify` cannot answer this. Its `--surface` flag does not DERIVE a workspace: the workspace
* comes from `--workspace` or `$CMUX_WORKSPACE_ID`, and `--surface` is only validated against it, so
* for a space outside the caller's own workspace `identify` reports `"caller": null` and exits 0 — a
* silent wrong answer, which is the one thing a lookup must never give. `list-panes` does not report
* an owning workspace either; it takes one as an input FILTER.
*
* So this goes through `rpc`, cmux's documented raw-socket verb (`docs/cli-contract.md`, which carries
* a worked `surface_id` example): `surface.list` resolves its target workspace FROM a `pane_id` or
* `surface_id` when given no workspace, and echoes it at the top level of the response. The
* first-class alternative is a sweep — `workspace list`, then `list-panels --workspace` per row — which
* is what cmux itself does internally, at one round trip per workspace instead of one total.
*
* `rpc` skips the id-format pass unless asked, so the response carries BOTH `workspace_ref` and
* `workspace_id`; the ref is preferred for the reason `parseGroupRef` prefers it.
*
* **The tab id is not always a PANE, and the answer is verified rather than assumed.** `group` takes a
* TAB id, which on this backend is a pane ref for a split (`pane.create` reports `pane_ref`) and a
* SURFACE ref for a workspace open (`workspace.create` reports no pane, so `openedSurface` falls back
* to the surface). The coordinator resolves a `kind:N` selector through a handle registry that is
* keyed by the ref STRING and not by kind, so a surface handle passed as `pane_id` resolves to a UUID
* that names no pane — and the routing then quietly falls back to the CALLER's own workspace, the
* silent wrong answer this lookup exists to avoid.
*
* So each attempt is checked against its own result: a correctly routed `surface.list` returns the
* workspace CONTAINING the handle, so its rows must carry that handle as a surface or as a pane. When
* they do not, the routing fell back and the answer is discarded; the surface spelling is tried next,
* and a second miss reports nothing rather than a workspace nobody asked about.
*
* Read off cmux's own Swift source, NOT verified against a live binary — see the header.
*/
function paneToWorkspace(exec, tabId) {
	return workspaceHolding(exec, { pane_id: tabId }, tabId) ?? workspaceHolding(exec, { surface_id: tabId }, tabId);
}
/** One `surface.list` routing attempt, kept only when its rows actually contain `tabId`. */
function workspaceHolding(exec, params, tabId) {
	const out = exec("cmux", [
		"rpc",
		"surface.list",
		JSON.stringify(params)
	]);
	if (!out) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!parsed || typeof parsed !== "object") return void 0;
	const shape = parsed;
	const workspace = shape.workspace_ref ?? shape.workspace_id;
	if (!workspace) return void 0;
	return (Array.isArray(shape.surfaces) ? shape.surfaces : []).some((row) => {
		if (!row || typeof row !== "object") return false;
		const item = row;
		return item.ref === tabId || item.id === tabId || item.pane_ref === tabId || item.pane_id === tabId;
	}) ? workspace : void 0;
}
/**
* Every surface in the caller's workspace — the one read `listPanes`, `paneExists`, `isPaneFocused`
* and `rename` all share.
*
* `list-panels` (`surface.list`), NOT `list-panes` (`pane.list`). The two verbs report different
* tiers and different shapes: `list-panes` answers `{"panes":[…]}`, one row per geometric container,
* carrying surface ids as flat arrays, no title and no focus per surface. This function used to read
* that verb and to require a top-level ARRAY of panes each holding an array of surface OBJECTS —
* a shape cmux never emits, so it returned `[]` for every real response and took all three members
* down with it: an always-empty listing, a `paneExists` that was always false, and an `isPaneFocused`
* that was always unknown.
*
* `ref` before `id` for the reason `parseGroupRef` gives: the default `--id-format refs` strips `id`
* from any object carrying a sibling `ref`, and `--id-format uuids` does the reverse, so reading both
* is what makes this work under either.
*/
function listCmuxSurfaces(exec) {
	const out = exec("cmux", ["--json", "list-panels"]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!parsed || typeof parsed !== "object") return [];
	const rows = parsed.surfaces;
	if (!Array.isArray(rows)) return [];
	const surfaces = [];
	for (const row of rows) {
		if (!row || typeof row !== "object") continue;
		const item = row;
		const id = item.ref ?? item.id;
		if (!id) continue;
		const surface = { id };
		if (item.title) surface.title = item.title;
		if (typeof item.focused === "boolean") surface.focused = item.focused;
		const pane = item.pane_ref ?? item.pane_id;
		if (pane) surface.pane = pane;
		if (item.selected_in_pane === true) surface.selected = true;
		surfaces.push(surface);
	}
	return surfaces;
}
/**
* The surface a `rename` names, given either a surface handle or a pane handle.
*
* A surface handle answers itself. A pane handle answers the surface that pane is SHOWING
* (`selected_in_pane`), falling back to its first — a pane with several tabs has no single name, and
* the one the user is looking at is the only defensible choice among them. Neither kind is parsed:
* the listing is what says which is which, so a UUID under `--id-format uuids` resolves exactly as a
* `surface:7` ref does.
*/
function resolveSurface(exec, id) {
	const surfaces = listCmuxSurfaces(exec);
	if (surfaces.some((s) => s.id === id)) return id;
	const inPane = surfaces.filter((s) => s.pane === id);
	if (inPane.length === 0) return void 0;
	return (inPane.find((s) => s.selected) ?? inPane[0])?.id;
}
function openedSurface(surfaceId, paneRef, workspace) {
	const opened = {
		id: surfaceId,
		tab: paneRef ?? surfaceId
	};
	if (workspace) opened.workspace = workspace;
	return opened;
}
/**
* Run the caller's launch command in the freshly opened surface, carrying whatever the route could
* not set natively.
*
* `cwd` is passed ONLY by the `pane:*` route, the one route with no `--cwd` flag to send. Both
* compensations — the env prefix and the `cd` — and the order they compose in are `launchFallback`'s
* (`env-fallback.ts`); this route hands it what it lost and submits what comes back. `mux.otty.ts`
* calls the same function for the same reason, which is why the rule lives there and not here.
*/
function runLaunch$3(adapter, exec, target, env, launch, cwd) {
	const fallback = launchFallback(env, launch, cwd);
	if (fallback.kind === "dropped") process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this cmux surface — cmux has no --env flag on new-pane/new-surface, and its workspace --env is not adopted yet
`);
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The core key vocabulary's cmux spelling. cmux uses lowercase key names: enter, tab, escape, etc.
*/
const CMUX_KEY_RENAMES = {
	Enter: "enter",
	Tab: "tab",
	Escape: "escape",
	Backspace: "backspace",
	Space: "space",
	Up: "up",
	Down: "down",
	Left: "left",
	Right: "right",
	"C-c": "ctrl+c"
};
function toCmuxKey(key) {
	return CMUX_KEY_RENAMES[key] ?? key.toLowerCase();
}
/**
* The seam's own precondition on `MuxOpenOptions.ratio`: a fraction STRICTLY between 0 and 1.
*
* `ratio` is the fraction kept by the ORIGINAL pane. Outside `0 < ratio < 1` there is no split it can
* name: `1 - ratio` goes negative above 1 (tmux `-l -50%` / wezterm `--percent -50`), and 0 or 1 hands
* one side the whole region and the other nothing — a mistake, never an intent worth honoring. Left
* unrendered these produce a silently broken split, not an error, which is the exact silent-wrong
* output this seam's loud-over-quiet preference exists to refuse.
*
* Enforced HERE, at the seam, rather than left to each caller, because the invariant is a universal
* property of what a ratio IS — true on every backend — not a per-caller policy. (The DEGRADE policy —
* what a caller does when a backend cannot size a split at all — genuinely stays the caller's, unchanged;
* range validity and degrade policy are different questions.) A caller cannot reach an adapter with an
* out-of-range ratio and have it silently rendered; `template`'s schema still refuses one earlier, per
* node, with a path-qualified message, so the two layers do different jobs and the seam is the backstop.
*
* The guard lives WITH the rendering: it is called by each backend's size render helper, so a backend
* that cannot size a split (zellij) renders no ratio and so never reaches this guard — a dropped value
* is never checked, valid or not, which is the same as the even-default degrade its callers already take.
*/
function assertRatioInRange(ratio) {
	if (!Number.isFinite(ratio) || ratio <= 0 || ratio >= 1) throw new Error(`ratio must be strictly between 0 and 1 — got ${ratio}`);
}
/**
* The READ WINDOW: how much of a pane a capture asks for, and whether rows sat above what came back.
*
* Both halves live here because they are one question. A capture is bounded — by the caller's `lines`,
* or by the backend's own default (the viewport on all four) — and "was anything dropped" is a
* property of that bound. Unbind the window (`lines: 'all'`) and the answer is `false` by
* construction, with no probe to spend.
*
* The truncation rule itself is shared by every adapter so the four backends answer
* `MuxReadResult.truncated` by one definition rather than four that can drift — the same reason
* `pollForOutput` owns one poll cadence for the three polling backends.
*
* Pure, and deliberately so: the tricky half of the answer is a row count, testable with no
* multiplexer at all (`template-capture`'s geometry derivation is the precedent). Each adapter owns
* only the one thing that genuinely differs — how its backend spells "one row deeper".
*/
/**
* How many terminal ROWS a capture carries.
*
* A trailing newline is a terminator, not an empty row: `capture-pane` and `dump-screen` both end
* their output with one, so counting it would make every capture look one row longer than the screen
* and — worse — would compare unequal against a probe that happened not to end with one. An empty
* capture is zero rows, not one.
*/
function capturedRows(text) {
	if (text === "") return 0;
	return (text.endsWith("\n") ? text.slice(0, -1) : text).split("\n").length;
}
/**
* Whether `capture` omitted older rows, judged against `deeper` — the SAME read taken one row further
* back.
*
* More rows in the deeper read means there was output above the captured window that the caller did
* not receive. An equal (or smaller) count means the deeper read had nothing more to give: the
* backend clamped at the top of what it holds, so the caller has everything there is.
*
* Row counts, not text equality, because the two reads are not required to render the shared rows
* identically — herdr's deeper probe reads a different `--source`, and a backend may re-wrap. What
* both reads DO agree on is how many rows they returned, and that is the whole question.
*/
function isReadTruncated(capture, deeper) {
	return capturedRows(deeper) > capturedRows(capture);
}
/**
* The row count that stands in for "the whole scrollback" on a backend whose read takes a NUMBER and
* has no all-history token of its own (WezTerm's `--start-line`, herdr's `--lines`) — tmux (`-S -`)
* and Zellij (`--full`) say it exactly and never reach for this.
*
* A million rows is past any real pane's history (tmux's own `history-limit` defaults to 2000) and
* both backends CLAMP an over-deep window to what they hold rather than failing, so this reads as
* "everything" without pretending to be a precise number. It stays under a u32, which is what herdr's
* CLI parses `--lines` as.
*/
const FULL_SCROLLBACK_LINES = 1e6;
const right = (rect) => rect.x + rect.width;
const bottom = (rect) => rect.y + rect.height;
const HORIZONTAL = {
	direction: "right",
	start: (r) => r.x,
	end: right
};
const VERTICAL = {
	direction: "down",
	start: (r) => r.y,
	end: bottom
};
/**
* The lowest cut on this axis that separates the panes cleanly, or `undefined` if none does.
*
* Taking the LOWEST rather than any is what produces a right-comb for an n-ary row: three panes side
* by side cut first into `[a][b c]`, then `[b][c]` — the exact tree `desugar`'s `comb` emits for
* `arrange: even-horizontal`, reached from the opposite direction.
*
* A candidate is any pane's start edge. It separates cleanly when every pane lies wholly before it
* or wholly after it, and both sides have something in them.
*/
function findCut(panes, axis) {
	const candidates = [...new Set(panes.map((p) => axis.start(p.rect)))].sort((a, b) => a - b);
	for (const at of candidates) {
		const first = panes.filter((p) => axis.end(p.rect) <= at);
		const second = panes.filter((p) => axis.start(p.rect) >= at);
		if (first.length === 0 || second.length === 0) continue;
		if (first.length + second.length !== panes.length) continue;
		return {
			direction: axis.direction,
			ratio: ratioOf(panes, second, axis),
			first,
			second
		};
	}
}
/**
* The fraction of the split region kept by `first` — the schema's `ratio`.
*
* Measured as the COMPLEMENT of what `second` occupies, over the whole region: `1 - second/total`.
* The obvious `first / (first + second)` is subtly wrong on any backend that draws a divider, and
* the arithmetic says why — tmux splitting a 50-row region reports 34 + 15, with the 51st row eaten
* by the divider. `first / (first + second)` reads 34/49 = 0.69; the true split was 0.7, and the
* divider row belongs to neither pane's height while still costing the region a row.
*
* Taking the complement puts that row back where the backend's own arithmetic puts it: tmux's `-l`
* sizes the NEW pane, so `second` is exactly the fraction asked for and `first` keeps the rest,
* divider included. That reads 1 - 15/50 = 0.7 — the number the split was actually made with. On a
* backend with no divider (herdr) the two formulas agree, so nothing is traded for the fix.
*
* Both checked against live binaries: this recovers tmux's `-l 40%`/`-l 30%` splits as 0.6/0.7
* exactly, and reproduces herdr's to within the cell it rounds to.
*/
function ratioOf(all, second, axis) {
	const total = extent(all, axis);
	if (total <= 0) return .5;
	return 1 - extent(second, axis) / total;
}
/** How far a group of panes reaches along an axis — its bounding box on that axis. */
function extent(panes, axis) {
	const starts = panes.map((p) => axis.start(p.rect));
	const ends = panes.map((p) => axis.end(p.rect));
	return Math.max(...ends) - Math.min(...starts);
}
/**
* Cut the region into a binary tree, recursively.
*
* **`right` is tried before `down`, and the order is load-bearing on a grid.** A 2x2 is genuinely
* ambiguous — cutting it vertically first and horizontally first both describe the same screen, and
* neither is more true. Columns-then-rows is the tie-break because that is what `desugar`'s `tiled`
* emits, so a tiled pool exports back as the tree it was built from rather than its transpose.
*
* A region no cut separates cannot come out of a multiplexer: both backends build regions BY
* splitting, so every region they can report is guillotine-cuttable by construction. Reaching the
* throw means the geometry did not come from where we think it did — which is worth saying loudly
* rather than papering over with a tree that misplaces the user's panes.
*/
function partition(panes) {
	if (panes.length === 1) return {
		type: "pane",
		pane: panes[0]
	};
	const cut = findCut(panes, HORIZONTAL) ?? findCut(panes, VERTICAL);
	if (!cut) throw new Error(`this region's panes do not form a splittable tree (${panes.length} panes: ${panes.map((p) => p.id).join(", ")}) — export can only capture a region built by splitting`);
	return {
		type: "split",
		direction: cut.direction,
		ratio: cut.ratio,
		first: partition(cut.first),
		second: partition(cut.second)
	};
}
/**
* The split a pane sits DIRECTLY inside, with the numbers a resize needs — or `undefined` when the
* region has no split at all (a single-pane region: nothing to take a fraction of).
*
* **The target is always one WHOLE side of the split it encloses.** That falls out of the guillotine
* derivation rather than being asserted: a leaf's parent is the last cut before it, so whichever side
* of that cut the target lands on holds the target and nothing else. The OTHER side may be a group of
* panes, which is why it is reported as an extent rather than a pane — a backend sizes the target, and
* the group on the far side takes what is left.
*
* **Extents, not ratios alone, because the backends need different arithmetic.** tmux's
* `resize-pane -x/-y` takes CELLS, so it needs the split region's extent to turn a fraction into one;
* herdr's `pane resize --amount` takes a ratio DELTA, so it needs the fraction the split is at now.
* Reporting both raw facts keeps the per-backend conversion in the adapter that owns it — the same
* split `MuxOpenOptions.ratio` already makes, where the seam's number is one thing and each backend's
* rendering of it is another.
*
* **`extent` includes the divider a backend draws.** It is the split region's own span, so on tmux
* `targetExtent + otherExtent` falls one short of it and on herdr the two add up exactly. Neither
* adapter hard-codes which: the divider is `extent - targetExtent - otherExtent`, measured from the
* rects the backend just reported.
*/
function enclosingSplit(panes, paneId) {
	if (!panes.some((p) => p.id === paneId)) throw new Error(`pane ${paneId} is not in the region described (${panes.map((p) => p.id).join(", ")})`);
	let node = partition(panes);
	while (node.type === "split") {
		const split = node;
		const targetIsFirst = holds(split.first, paneId);
		const side = targetIsFirst ? split.first : split.second;
		const other = targetIsFirst ? split.second : split.first;
		if (side.type !== "pane") {
			node = side;
			continue;
		}
		const axis = split.direction === "right" ? HORIZONTAL : VERTICAL;
		return {
			direction: split.direction,
			targetIsFirst,
			firstRatio: split.ratio,
			extent: extent(leaves(split), axis),
			targetExtent: extent([side.pane], axis),
			otherExtent: extent(leaves(other), axis)
		};
	}
}
/** Whether `paneId` is somewhere under `node`. */
function holds(node, paneId) {
	return leaves(node).some((p) => p.id === paneId);
}
/** Every pane under `node`, in order. */
function leaves(node) {
	return node.type === "pane" ? [node.pane] : [...leaves(node.first), ...leaves(node.second)];
}
/**
* The synchronous twin of the library's `normalizeWorktreePath`, for the one caller that cannot await:
* a multiplexer adapter keying its worktree bindings inside the synchronous `Exec` convention. Both
* resolve through the native `realpath`, so a binding keyed here matches a root the library listed.
* Falls back to `resolve` for a path not on disk, where there is no link to follow.
*/
function normalizeWorktreePathSync(path) {
	try {
		return realpathSync.native(path);
	} catch {
		return resolve(path);
	}
}
/**
* herdr backend — detected via `$HERDR_ENV`. herdr (https://herdr.dev) is an agent-aware terminal
* multiplexer that also reports real busy-state (working / idle / blocked / done); this adapter
* only drives its pane lifecycle, not the state feed. Talks to herdr's own CLI (`herdr pane ...`)
* rather than its Unix-socket API, so it composes with this codebase's synchronous `Exec`
* convention exactly like the tmux adapter — no new client/transport needed.
*
* The pane lifecycle (split/run/read/close) is verified against a live herdr binary; `pane split`
* returns a JSON `pane_info` envelope whose id is extracted in `parsePaneId`.
*
* **Verified against 0.8.2** (protocol 20), re-probed against a live server by re-running
* `mux.herdr.integration.test.ts` — the real-boundary suite, not a hand check. Everything this
* adapter drives held: the split/read/run/send-keys lifecycle, `pane wait-output`'s success and
* error envelopes, `pane list`/`get`/`layout`, `workspace create`/`tab create`, and the `env` and
* worktree parameter sets below. The per-claim markers that follow name the version each was LAST
* established against — a claim still reading 0.7.4/0.7.5/0.8.0 is one a later release gave no
* occasion to re-measure (no attached client, or no live agent in the pane), not one that failed.
*
* What 0.8.2 did NOT re-establish, stated so the claim above is not read wider than it is: the two
* current-pane-context opens (`at:'tab'`, `at:'pane:right'`) skip when the suite runs INSIDE a herdr
* pane, and they are the only cases that exercise `--current`. 0.8.2 fixed `pane current`, `pane
* get`, and `pane layout --current` to resolve the CALLING pane rather than another client's focused
* pane (herdr #2297, #2298) — but that fix names none of `pane split`, which is where this file's one
* `--current` sits. So the 0.7.4 caveat on it below stands, unmeasured against 0.8.2 rather than
* re-confirmed.
*/
const herdrMuxAdapter = withJumpHistory({
	name: "herdr",
	canSizeSplits: true,
	/**
	* Every creating verb this adapter issues carries `--no-focus`, so no open moves the user.
	*
	* `workspace create` and `tab create` have carried it from the start. `pane split` did NOT, and
	* measuring it against a live 0.8.2 is what settled whether that was a hole: with the client
	* focused on the pane being split, a bare `herdr pane split` left focus exactly where it was, and
	* so did the same command with `--no-focus`. herdr's split simply does not activate what it
	* creates. So the flag added there is a measured NO-OP today, and it is passed anyway — the seam
	* now DECLARES this property, and a declaration backed by a backend default is one a future herdr
	* release can falsify without anything here having to be wrong first. Every route saying what it
	* wants is what makes the boolean above enforceable rather than incidental.
	*
	* No focus move to undo on top of that: `pane split <id>` names its target directly, so herdr
	* never has to VISIT a pane to choose which one gets split.
	*/
	/**
	* `true` — `herdr pane zoom <PANE_ID> --on|--off`, the one backend on this seam whose native verb is
	* already ABSOLUTE rather than a toggle. Driven live on 0.9.0, and pinned to the 0.8.0 CI pin from
	* that binary's OWN bundled schema rather than from a version guess: `herdr api schema --json` on
	* 0.8.0 (protocol 19) carries `pane.zoom` with `PaneZoomParams { mode, pane_id }`, and its
	* `PaneLayoutSnapshot` REQUIRES both `zoomed: boolean` and `focused_pane_id: string` — the two
	* fields `isPaneZoomed` composes. So neither half of this member depends on a herdr newer than the
	* one `pull-request.yml` drives. (0.8.0 could not be driven directly here: it answers a 0.9.0
	* server with `protocol_mismatch`, and herdr has no throwaway-server mode to start an old one
	* beside it.)
	*/
	canZoomPanes: true,
	/**
	* `true` for both, and herdr is the one backend that spells them as a SINGLE verb: `herdr pane
	* move <PANE_ID>`, whose own usage prints three mutually exclusive forms —
	* `--tab <id> --split right|down [--target-pane <id>]`, `--new-tab [--workspace <id>]`, and
	* `--new-workspace`. Driven live on 0.9.0 in a throwaway workspace for all three.
	*
	* Pinned to the 0.8.0 CI pin against that binary directly rather than by a version guess: the
	* v0.8.0 release binary's `pane move --help` lists exactly the same option set (`--tab --split
	* --target-pane --ratio --new-tab --workspace --new-workspace --label --tab-label
	* --focus --no-focus`), so neither member depends on a herdr newer than the one
	* `pull-request.yml` drives.
	*/
	canMovePanes: true,
	canBreakPanes: true,
	/**
	* `'preserved'`: `--no-focus` is a real flag on `workspace create`, `tab create` and `pane split`,
	* and every route passes it. `pane split --pane` names the anchor directly, so no route has to
	* focus a pane in order to choose one — there is nothing to undo on top of the suppression.
	*/
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const label = opts.label ? ["--label", opts.label] : [];
		const env = envFlags(opts.env);
		let opened;
		if (at === "workspace") {
			const out = exec("herdr", [
				"workspace",
				"create",
				"--cwd",
				opts.cwd,
				...label,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr workspace create failed"));
			opened = parseRootPaneId(out, "herdr workspace create");
		} else if (at === "tab") {
			const out = exec("herdr", [
				"tab",
				"create",
				...opts.within ? ["--workspace", opts.within] : [],
				"--cwd",
				opts.cwd,
				...label,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr tab create failed"));
			opened = parseRootPaneId(out, "herdr tab create");
		} else if (at === "pane:float") refuseFloatingPane(herdrMuxAdapter.name);
		else {
			const direction = at === "pane:down" ? "down" : "right";
			const from = opts.from ? [opts.from.id] : ["--current"];
			const size = opts.ratio != null ? ["--ratio", toHerdrRatio(opts.ratio)] : [];
			const out = exec("herdr", [
				"pane",
				"split",
				...from,
				"--direction",
				direction,
				"--cwd",
				opts.cwd,
				...size,
				...env,
				"--no-focus"
			]);
			if (!out) throw new Error(withReason(exec, "herdr pane split failed"));
			opened = parsePaneId(out);
			if (opts.label) herdrMuxAdapter.rename(exec, opened, "pane", opts.label);
		}
		if (opts.launch) herdrMuxAdapter.submit(exec, opened, opts.launch);
		return opened;
	},
	rename(exec, target, tier, name) {
		exec("herdr", [
			tier,
			"rename",
			target.id,
			name
		]);
	},
	group() {},
	worktree: herdrWorktreeCapability(),
	sendText(exec, target, text) {
		exec("herdr", [
			"pane",
			"send-text",
			target.id,
			text
		]);
	},
	sendKeys(exec, target, keys) {
		exec("herdr", [
			"pane",
			"send-keys",
			target.id,
			...keys
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			exec("herdr", [
				"pane",
				"send-keys",
				target.id,
				"Enter"
			]);
			return;
		}
		exec("herdr", [
			"pane",
			"run",
			target.id,
			text
		]);
	},
	/**
	* 0.8.0 added a `truncated` boolean to the read result, and it is REQUIRED in the socket schema's
	* `PaneReadResult` — but it is not reachable from here, and that is a fact about the CLI rather than
	* a choice: `herdr pane read` prints the pane's bare TEXT, no envelope, and its only 0.8.0 additions
	* are `--format`/`--ansi`/`--raw`, which select the text's escaping. There is no `--json`. So the
	* flag rides the socket API this adapter deliberately does not speak, and the one CLI surface that
	* does hand back the envelope is `pane wait-output` (`.result.read.truncated` — seen live on 0.8.0).
	* Surfacing truncation therefore costs a return-shape change, not a flag; see issue #100, which owns
	* it across all four backends. Noted here so the next reader does not re-derive the dead end.
	*/
	read(exec, target, opts) {
		if (opts?.lines === "all") {
			const text = paneRead(exec, target, "recent", FULL_SCROLLBACK_LINES);
			return opts.truncation ? {
				text,
				truncated: false
			} : { text };
		}
		const text = paneRead(exec, target, "visible", opts?.lines);
		if (!opts?.truncation) return { text };
		return {
			text,
			truncated: isReadTruncated(text, paneRead(exec, target, "recent", capturedRows(text) + 1))
		};
	},
	/**
	* The one backend with a NATIVE wait: `pane wait-output` blocks in herdr itself (arrived in 0.7.5,
	* still native in 0.8.0), so no poll loop is run here and no snapshot is pulled across the CLI
	* boundary on every tick.
	*
	* `--source visible` is pinned rather than left to herdr's own default (`recent_unwrapped`, verified
	* against 0.7.5 — the help still says `recent` in 0.8.0). The seam's rule is that a wait searches exactly what
	* `read` returns, and `read` pins `visible` here; taking the default would make the same wait mean a
	* different snapshot on this backend than on every polling one.
	*
	* Telling a TIMEOUT (an answer) from a broken wait (a failure) is the whole difficulty, because herdr
	* spells both the same way: exit 1 with an error envelope on stderr, so `Exec` yields `null` for
	* either. Two tiers answer it, in order:
	*
	* 1. **The envelope's `code`**, when the runner captured stderr into `lastError` (re-verified against
	*    0.8.0: `{"error":{"code":"timeout",…}}` vs `{"error":{"code":"pane_not_found",…}}`). Exact.
	* 2. **A live pane that actually consumed the deadline**, when it did not. `Exec.lastError` is
	*    specified as a diagnostic and NEVER a control-flow signal — a runner that discards stderr must
	*    still work — so the code cannot be the only answer. Liveness alone is not enough either, and the
	*    reason is a whole released version of the backend: herdr 0.7.4 has no `pane wait-output` at all,
	*    so it answers with clap's usage text (not an envelope) INSTANTLY, and a liveness-only rule reads
	*    that as "timed out" — a silently wrong answer for a wait that never ran. Elapsed time is the fact
	*    that separates them and needs no stderr: a wait that returns in a fraction of its own timeout did
	*    not wait. Both must hold — the pane is live AND the deadline was spent — or this throws.
	*
	* A timeout costs ONE extra `read`, because herdr's timeout envelope carries no snapshot and the seam
	* promises the caller the evidence its verdict was reached on. It is taken at the deadline, so it is
	* the same "last look at the pane" a polling backend returns, one poll interval later.
	*/
	async waitForOutput(exec, target, opts) {
		assertWaitPattern(opts);
		const now = opts.now ?? (() => Date.now());
		const pattern = opts.match != null ? ["--match", opts.match] : ["--regex", opts.regex];
		const args = [
			"pane",
			"wait-output",
			target.id,
			"--source",
			"visible",
			"--timeout",
			String(opts.timeoutMs)
		];
		args.push(...pattern);
		if (opts.lines != null) args.push("--lines", String(opts.lines));
		const started = now();
		const out = exec("herdr", args);
		if (out == null) {
			if (!isHerdrWaitTimeout(exec, target, opts.timeoutMs, now() - started)) throw new Error(withReason(exec, `herdr pane wait-output failed for pane ${target.id}`));
			const readOpts = opts.lines != null ? { lines: opts.lines } : void 0;
			return {
				matched: false,
				output: herdrMuxAdapter.read(exec, target, readOpts).text
			};
		}
		return parseWaitOutput(out);
	},
	focus(exec, target) {
		if (exec(process.execPath, [
			"-e",
			HERDR_FOCUS_SCRIPT,
			target.id
		]) !== null) return;
		const { workspaceId, tabId } = parsePaneLocation$2(exec("herdr", [
			"pane",
			"get",
			target.id
		]), target.id);
		exec("herdr", [
			"workspace",
			"focus",
			workspaceId
		]);
		exec("herdr", [
			"tab",
			"focus",
			tabId
		]);
	},
	teardown(exec, target) {
		exec("herdr", [
			"pane",
			"close",
			target.id
		]);
	},
	paneExists(exec, target) {
		return exec("herdr", [
			"pane",
			"read",
			target.id,
			"--source",
			"visible"
		]) !== null;
	},
	isPaneFocused(exec, target) {
		const out = exec("herdr", [
			"pane",
			"get",
			target.id
		]);
		if (out == null) return void 0;
		try {
			const focused = JSON.parse(out)?.result?.pane?.focused;
			return typeof focused === "boolean" ? focused : void 0;
		} catch {
			return;
		}
	},
	/**
	* `pane zoom <id> --on|--off` — herdr is the only backend here whose own verb is absolute, so no
	* toggle has to be composed. It is idempotent too: a second `--on` on an already-zoomed pane
	* answered `{"changed":false,"focus_changed":false}` on a live 0.9.0.
	*
	* **The guard is still not optional, and this is the backend that proves why.** herdr's zoom is a
	* TAB-tier fact — `pane layout` reports one `zoomed` for the whole tab — and `--off` names the pane
	* to FOCUS, not the pane to unzoom. Measured on 0.9.0 in a throwaway workspace: with p2 zoomed,
	* `herdr pane zoom p3 --off` unzoomed **p2** and moved focus to p3. So an unguarded
	* `setPaneZoom(p3, false)` — a request that asks for nothing, since p3 was never zoomed — would
	* silently unzoom a pane the caller never named. Reading first turns that into the no-op the seam
	* promises.
	*
	* `--on` moves focus to the pane (`focus_changed: true` on the same probe), which
	* `MuxAdapter.setPaneZoom` declares rather than compensates; `--off` on the zoomed pane moves
	* nothing, since that pane already holds the focus.
	*/
	setPaneZoom(exec, target, zoomed) {
		if (herdrMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (exec("herdr", [
			"pane",
			"zoom",
			target.id,
			zoomed ? "--on" : "--off"
		]) == null) throw new Error(withReason(exec, `herdr could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
	},
	/**
	* `pane layout --pane <id>`, whose payload carries `zoomed` for the TAB plus `focused_pane_id` —
	* so the per-pane answer the seam promises is the conjunction, tmux's shape under different key
	* names. Verified live on 0.9.0.
	*
	* `pane list` is deliberately NOT the source, and its absence is why `LivePane` grew no `zoomed`
	* column: a live 0.9.0 `herdr pane list` carries no zoom key on any record at all, so the only
	* read herdr has costs one call PER TAB. See `MuxAdapter.isPaneZoomed`.
	*
	* Parsed defensively, exactly as `isPaneFocused` is: null output, an error envelope, a missing or
	* non-boolean `zoomed`, or a parse failure all fold to `undefined` rather than a false `false`.
	*/
	isPaneZoomed(exec, target) {
		const out = exec("herdr", [
			"pane",
			"layout",
			"--pane",
			target.id
		]);
		if (out == null) return void 0;
		try {
			const layout = JSON.parse(out)?.result?.layout;
			if (typeof layout?.zoomed !== "boolean") return void 0;
			return layout.zoomed === true && layout.focused_pane_id === target.id;
		} catch {
			return;
		}
	},
	/**
	* `pane move <src> --tab <dst tab> --split <side> --target-pane <dst> --no-focus`.
	*
	* The DESTINATION PANE's tab has to be resolved first, because `--tab` is not optional: herdr
	* refuses the command outright without it (its usage line is `move <pane_id> --tab <tab_id>
	* --split right|down …`, and the flagless form printed usage and did nothing on 0.9.0). The seam's
	* destination is a pane, so `pane get <dst>` supplies the tab and the pane rides along as
	* `--target-pane` — which is what makes the placement the caller's rather than herdr's, since
	* `--tab` alone splits whichever pane that tab happens to have focused.
	*
	* `--no-focus` for the reason every other route here passes it: a driver moving a pane should not
	* drag the human's view along. Measured on 0.9.0 — the destination tab's own focused pane was
	* unchanged afterwards.
	*
	* herdr NO-OPS a move into the tab the pane is already in, `--target-pane` or not
	* (`{"changed":false}` on 0.9.0, with the pane left exactly where it was). That is reported as it
	* happened: the returned `OpenedPane` is the pane's real, unchanged location rather than the one
	* the caller asked for.
	*/
	movePane(exec, target, destination, side) {
		const { tabId } = parsePaneRecord(exec("herdr", [
			"pane",
			"get",
			destination.id
		]));
		if (!tabId) throw new Error(`herdr could not resolve the tab of destination pane ${destination.id}`);
		const out = exec("herdr", [
			"pane",
			"move",
			target.id,
			"--tab",
			tabId,
			"--split",
			side,
			"--target-pane",
			destination.id,
			"--no-focus"
		]);
		if (!out) throw new Error(withReason(exec, `herdr could not move pane ${target.id} to ${destination.id}`));
		return parseMovedPane(out, "herdr pane move");
	},
	/**
	* `pane move <src> --new-tab|--new-workspace --no-focus` — the same verb as `movePane`, a disjoint
	* flag set, which is why the seam keeps them as two members rather than one.
	*
	* **`--new-workspace` REWRITES THE PANE ID**, and this is the backend that forced `breakPane` to
	* return an `OpenedPane` at all: herdr ids are workspace-scoped, so on 0.9.0 `pane move wRT:p2
	* --new-workspace` answered with the same terminal carrying the id `wRV:p1`. The old id keeps
	* resolving as an alias and disappears from `pane list` — see `parseMovedPane`. `--new-tab` keeps
	* the id and changes only the tab.
	*
	* Both forms mint a fresh space even when the pane is ALREADY alone in its tab — measured, a
	* second `--new-tab` moved `wRD:t3` to `wRD:t4` — which is where herdr differs from tmux's no-op,
	* a difference `MuxAdapter.breakPane` declares rather than hides.
	*/
	breakPane(exec, target, at) {
		const out = exec("herdr", [
			"pane",
			"move",
			target.id,
			at === "workspace" ? "--new-workspace" : "--new-tab",
			"--no-focus"
		]);
		if (!out) throw new Error(withReason(exec, `herdr could not break out pane ${target.id} into its own ${at}`));
		return parseMovedPane(out, "herdr pane move");
	},
	listPanes(exec) {
		return listHerdrPanes(exec);
	},
	regions: {
		describeRegion(exec, target) {
			return herdrRegionPanes(exec, target.id, herdrPaneDetails(exec));
		},
		/**
		* `pane resize --direction <d> --amount <f>` — a signed DELTA on the enclosing split's ratio,
		* which is why the current ratio has to be read first. herdr's `--direction` names where the
		* DIVIDER moves, not which pane grows: `right`/`down` raise the split's ratio and `left`/`up`
		* lower it, whichever side of it the `--pane` sits on. So the target's side never enters the
		* direction — only the sign of the delta does.
		*
		* The current ratio is derived from the RECTS, not read off `layout.splits[].ratio`, for
		* `describeRegion`'s reason exactly: the splits array is flat and its parent links live only in
		* an undocumented id convention (`split_1_0`), so matching a pane to its split there would bet on
		* a spelling herdr never promised. The rects say the same thing in a fact it does promise.
		*
		* Verified against a live herdr 0.8.2 (`mux.herdr.integration.test.ts`), which is also where the
		* `--direction` semantics above were established: `--direction right --amount 0.1` moved a 0.5
		* split to 0.6 whether the `--pane` was the left one or the right one, and on a nested region
		* `--direction down` resized the enclosing stacked split rather than the outer one.
		*/
		resizePane(exec, target, ratio) {
			const split = enclosingSplit(herdrRegionPanes(exec, target.id, herdrPaneDetails(exec)), target.id);
			if (!split) throw new Error(`herdr pane ${target.id} is the only pane in its region — there is no split to resize`);
			const delta = toHerdrResizeDelta(split, ratio);
			if (delta === 0) return;
			const direction = herdrResizeDirection(split.direction, delta);
			if (exec("herdr", [
				"pane",
				"resize",
				"--pane",
				target.id,
				"--direction",
				direction,
				"--amount",
				String(Math.abs(delta))
			]) === null) throw new Error(withReason(exec, `herdr could not resize pane ${target.id}`));
		},
		/**
		* herdr HAS a workspace tier, so the workspace is a fact the backend holds rather than one
		* cyber-mux has to reconstruct: the caller's pane names its `workspace_id`, `tab list --workspace`
		* enumerates that workspace's tabs, and `pane list --workspace` hands back every pane already
		* stamped with the tab it sits in. No grouping tag is read here and none is written — the tier IS
		* the group, which is exactly why `open` ignores `workspaceGroup` on this backend.
		*
		* The one indirection: geometry is per-PANE (`pane layout --pane`), never per-tab, so each tab's
		* rects are fetched through any one pane that sits in it. That is safe and race-free, and both
		* halves were established against 0.7.4: `pane layout` reports live geometry for an UNFOCUSED tab
		* in a DIFFERENT workspace, so nothing has to be focused first and nothing moves while this runs.
		*
		* herdr's own native per-tab layout export would be the obvious road — it takes a `tab_id` — but
		* `layout` is still NOT a CLI verb in 0.8.0 (its top-level help lists no such subcommand); it is
		* socket-API-only, and this adapter speaks the CLI by design (so it composes with the synchronous
		* `Exec` seam). The road is closed, hence the pane indirection.
		*/
		describeWorkspace(exec, target) {
			const { workspaceId } = parsePaneRecord(exec("herdr", [
				"pane",
				"get",
				target.id
			]));
			if (!workspaceId) throw new Error(withReason(exec, `herdr could not resolve the workspace around pane ${target.id}`));
			const out = exec("herdr", [
				"tab",
				"list",
				"--workspace",
				workspaceId
			]);
			if (!out) throw new Error(withReason(exec, `herdr could not enumerate the tabs of workspace ${workspaceId}`));
			let reported;
			try {
				reported = JSON.parse(out)?.result?.tabs;
			} catch {
				throw new Error(`herdr tab list returned unparseable output: ${out.slice(0, 200)}`);
			}
			if (!Array.isArray(reported) || reported.length === 0) throw new Error(`herdr reported no tabs in workspace ${workspaceId}: ${out.slice(0, 200)}`);
			const details = herdrPaneDetails(exec, workspaceId);
			const tabs = [];
			for (const reportedTab of reported) {
				if (typeof reportedTab?.tab_id !== "string") continue;
				const tabId = reportedTab.tab_id;
				const anchor = [...details].find(([, detail]) => detail.tab === tabId)?.[0];
				if (!anchor) throw new Error(`herdr reported no panes in tab ${tabId} of workspace ${workspaceId}`);
				const tab = {
					id: tabId,
					panes: herdrRegionPanes(exec, anchor, details)
				};
				if (typeof reportedTab.label === "string" && reportedTab.label !== "") tab.label = reportedTab.label;
				tabs.push(tab);
			}
			if (tabs.length === 0) throw new Error(`herdr reported no usable tabs in workspace ${workspaceId}: ${out.slice(0, 200)}`);
			return tabs;
		}
	},
	agentLifecycle: { waitForState(exec, target, opts) {
		const until = opts.until ?? [];
		const status = parseReachedAgentStatus(exec("herdr", [
			"agent",
			"wait",
			target.id,
			...until.flatMap((state) => ["--until", state]),
			...opts.timeoutMs != null ? ["--timeout", String(opts.timeoutMs)] : []
		]));
		if (!status) throw new Error(withReason(exec, `herdr agent wait reported no reached agent_status for pane ${target.id}`));
		return status;
	} }
});
/**
* The set of `agent_status` values herdr reports — unchanged through 0.8.0, whose socket schema still
* declares `AgentStatus` as exactly this enum, and whose `agent wait --until` still lists exactly these
* five values. The runtime witness of the `AgentStatus`
* type, so a string read off a herdr envelope can be NARROWED to it rather than cast. A value outside
* this set is treated as absent (the feed said something this build does not model), never forced into
* the type.
*/
const AGENT_STATUSES = [
	"idle",
	"working",
	"blocked",
	"done",
	"unknown"
];
/** A value narrowed to `AgentStatus`, or `undefined` for anything else (a non-string, an empty string,
* or a status this build does not model) — the normalization both the listing and the wait share. */
function toAgentStatus(value) {
	return typeof value === "string" && AGENT_STATUSES.includes(value) ? value : void 0;
}
/**
* The `AgentStatus` a `herdr agent wait` run reached, read defensively from its JSON envelope —
* `{"result":{"agent":{…,"agent_status":"idle",…},"type":"agent_info"}}` (verified against 0.7.5), so
* the reached status lives at `.result.agent.agent_status`. Every unresolvable shape — `out` is null
* (an Exec failure), the JSON does not parse, or the field is missing/empty/unmodeled — folds to
* `undefined`, exactly as `parsePaneRecord`/`isPaneFocused` fold, so the caller states its own failure.
*/
function parseReachedAgentStatus(out) {
	if (out == null) return void 0;
	try {
		return toAgentStatus(JSON.parse(out)?.result?.agent?.agent_status);
	} catch {
		return;
	}
}
/**
* The rects of the region `paneId` sits in, joined with the cwd/label half.
*
* Two sources, because herdr splits the answer across two verbs: `pane layout` reports the region's
* rects (`layout.panes[].rect`) but carries no cwd and no label, while `pane list` carries both and
* no geometry. Neither alone can build a template — hence `details` is passed IN, so a caller reading
* many tabs pays for that list once rather than once per tab.
*
* `layout.splits[]` is deliberately ignored even though it reports `direction` and `ratio` outright.
* It is FLAT — `[{id:"split_0_root",...},{id:"split_1_0",...}]` — so the tree is recoverable only by
* parsing the parent out of that id string, a convention herdr's CLI help never documents and could
* respell without warning. The rects say the same thing in a fact herdr does promise, so the
* derivation runs off those; see `RegionInspector.describeRegion` in `mux.ts`.
*/
function herdrRegionPanes(exec, paneId, details) {
	const out = exec("herdr", [
		"pane",
		"layout",
		"--pane",
		paneId
	]);
	if (!out) throw new Error(withReason(exec, `herdr could not describe the region around pane ${paneId}`));
	let reported;
	try {
		reported = JSON.parse(out)?.result?.layout?.panes;
	} catch {
		throw new Error(`herdr pane layout returned unparseable output: ${out.slice(0, 200)}`);
	}
	if (!Array.isArray(reported) || reported.length === 0) throw new Error(`herdr pane layout reported no panes for ${paneId}: ${out.slice(0, 200)}`);
	return reported.filter((p) => typeof p?.pane_id === "string").map((p) => {
		const detail = details.get(p.pane_id);
		const pane = {
			id: p.pane_id,
			rect: {
				x: p.rect?.["x"] ?? 0,
				y: p.rect?.["y"] ?? 0,
				width: p.rect?.["width"] ?? 0,
				height: p.rect?.["height"] ?? 0
			}
		};
		if (detail?.cwd) pane.cwd = detail.cwd;
		if (detail?.label) pane.label = detail.label;
		return pane;
	});
}
/**
* Each pane's cwd, label and tab, keyed by pane id — the half `pane layout` does not report.
*
* `workspace` scopes the list to one workspace when the caller has one to scope by; omitting it lists
* every pane herdr can see, which is what a single-region read wants (it keys by pane id and never
* cares which workspace a pane came from).
*/
function herdrPaneDetails(exec, workspace) {
	const details = /* @__PURE__ */ new Map();
	const out = exec("herdr", [
		"pane",
		"list",
		...workspace ? ["--workspace", workspace] : []
	]);
	if (!out) return details;
	let panes;
	try {
		panes = JSON.parse(out)?.result?.panes;
	} catch {
		return details;
	}
	if (!Array.isArray(panes)) return details;
	for (const pane of panes) {
		if (typeof pane?.pane_id !== "string") continue;
		details.set(pane.pane_id, {
			cwd: pane.cwd,
			label: pane.label,
			tab: pane.tab_id
		});
	}
	return details;
}
/**
* herdr's repeatable `--env KEY=VALUE` — spelled the same way by exactly three verbs: `pane split`,
* `workspace create` and `tab create`, each backed by a native `env` Record in the socket schema
* (protocol 16).
*
* `worktree create`/`worktree open` are deliberately NOT in that list: their params are
* `[base, branch, cwd, focus, label, path, workspace_id]` and
* `[branch, cwd, focus, label, path, workspace_id]` — no `env` — and herdr rejects the flag with
* `unknown option: --env`. A caller needing env on that route uses the command-prefix fallback.
* Re-verified against 0.8.0: both param sets are unchanged in protocol 19's schema, and a live
* `worktree create --env` there still answers `unknown option: --env`.
*/
function envFlags(env) {
	return env ? Object.entries(env).flatMap(([k, v]) => ["--env", `${k}=${v}`]) : [];
}
/**
* The seam's `ratio` as the SIGNED delta `pane resize --amount` wants, in the same fraction-of-the-
* split-region units herdr's own `--ratio` uses at birth.
*
* Both numbers are the FIRST side's fraction, so the target's side is folded in here (`1 - ratio` when
* the target is the second side) and the direction below reads only the sign. Measured against the
* split's current ratio as `region-tree.ts` derives it, never against `layout.splits[].ratio` — one
* definition of "what this split is at" seam-wide is what makes a resize to the ratio a region was
* just described at a no-op.
*/
function toHerdrResizeDelta(split, ratio) {
	assertRatioInRange(ratio);
	const delta = (split.targetIsFirst ? ratio : 1 - ratio) - split.firstRatio;
	return Math.round(delta * 1e6) / 1e6;
}
/**
* Which way herdr moves the divider for a delta of this sign, on a split of this axis.
*
* `right`/`down` RAISE the enclosing split's ratio and `left`/`up` lower it — established against a
* live 0.8.2 rather than read off `--help`, which lists the four values and says nothing about what
* they move. The axis picks the pair because herdr resolves `--direction` against the nearest ancestor
* split on that axis: asking `right` of a pane inside a stacked split walks past it to the outer one,
* which would resize a split the caller never named.
*/
function herdrResizeDirection(axis, delta) {
	if (axis === "right") return delta > 0 ? "right" : "left";
	return delta > 0 ? "down" : "up";
}
/**
* `--ratio` takes the seam's number VERBATIM — herdr sizes the ORIGINAL pane, so no inversion, unlike
* tmux's `-l` and wezterm's `--percent`. The guard is the same one those two render helpers call: the
* seam refuses an out-of-range ratio here rather than pass `--ratio 5` (or `0`) through to a split herdr
* would then size wrong.
*/
function toHerdrRatio(ratio) {
	assertRatioInRange(ratio);
	return String(ratio);
}
/**
* Launch a command in a worktree's root pane, carrying env the worktree verb could not set at birth.
* The prefix-or-warn rule is the seam's (`env-fallback.ts`); this is the one route that invokes it,
* because it is the one route that loses env. With a command, env rides in as a prefix; with none and
* env asked for, it warns to stderr (stdout stays machine-readable) rather than dropping in silence.
*/
function carryLaunch(exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this worktree's workspace and no command was given to carry it — herdr worktree create/open take no env parameter
`);
		return;
	}
	if (fallback.command !== void 0) herdrMuxAdapter.submit(exec, target, fallback.command);
}
/**
* `herdr pane split` emits a JSON envelope, not a bare id:
* `{"id":"cli:pane:split","result":{"pane":{"pane_id":"w3:pB", ...},"type":"pane_info"}}`.
* The pane id herdr's other `pane` subcommands accept lives at `.result.pane.pane_id`. Extract it —
* passing the whole blob downstream lands it in a filename and blows the path length limit.
*/
function parsePaneId(out) {
	return parseOpenedPane(out, "herdr pane split", "pane");
}
/**
* `herdr pane get <id>` emits `{"result":{"pane":{"workspace_id":...,"tab_id":...,...}}}`, or an
* error envelope when the id no longer names a live pane. Every unresolvable shape — `out` is null
* (an Exec failure), the JSON does not parse, or a field is missing/empty/not a string — folds to the
* field simply being absent, so each caller states its OWN failure rather than inheriting one
* phrased for somebody else's verb.
*/
function parsePaneRecord(out) {
	if (out == null) return {};
	try {
		const pane = JSON.parse(out)?.result?.pane;
		return {
			workspaceId: nonEmpty(pane?.workspace_id),
			tabId: nonEmpty(pane?.tab_id)
		};
	} catch {
		return {};
	}
}
function nonEmpty(value) {
	return typeof value === "string" && value !== "" ? value : void 0;
}
/**
* The `code` of a herdr error envelope, when the runner captured one — how a wait's TIMEOUT (an answer)
* is told from any other failure (a throw). Read from `Exec.lastError` because that is where herdr's
* envelope lands: it is written to stderr with exit 1, so stdout is `null` for every failure alike and
* the code is the only thing that separates them. Defensive throughout — no reason, unparseable JSON, or
* a missing/non-string code all answer `undefined`, which routes to the throw rather than to a silent
* "timed out" the backend never said.
*/
/**
* How much of its own timeout a wait must actually spend before a failure is believed to BE that
* timeout. A fraction rather than the whole, because process start-up and clock granularity make an
* exact-or-greater comparison flaky on a real runner; wide enough that the case it exists to catch — a
* herdr with no `wait-output` subcommand, which returns in milliseconds — is nowhere near it.
*/
const HERDR_WAIT_ELAPSED_RATIO = .9;
/**
* Whether a failed `pane wait-output` was the DEADLINE passing rather than the wait breaking — the
* two-tier rule `waitForOutput` documents, kept out of the method so the tiers read as one decision.
*
* The envelope's code answers when the runner captured one. Otherwise the answer needs two facts, and
* neither alone is enough: the pane must be LIVE (a gone pane is a failure, `pollForOutput`'s rule) and
* the call must have SPENT the deadline (a wait that returned instantly never ran — herdr 0.7.4, whose
* usage text for an unknown subcommand is not an envelope to read a code from).
*/
function isHerdrWaitTimeout(exec, target, timeoutMs, elapsedMs) {
	const code = herdrErrorCode(exec.lastError);
	if (code != null) return code === "timeout";
	if (elapsedMs < timeoutMs * HERDR_WAIT_ELAPSED_RATIO) return false;
	return herdrMuxAdapter.paneExists(exec, target);
}
function herdrErrorCode(reason) {
	if (!reason) return void 0;
	try {
		return nonEmpty(JSON.parse(reason)?.error?.code);
	} catch {
		return;
	}
}
/**
* A successful `pane wait-output` envelope: the snapshot it matched in, and the line it matched on.
*
* `matched` is `true` by construction — herdr exits 0 only on a match, so reaching here IS the match;
* the parse only fills in the evidence. Defensive for the same reason `parsePaneRecord` is: a herdr
* build that reshapes the envelope degrades to a match with no snapshot, never to a failed wait.
*/
function parseWaitOutput(out) {
	let text;
	let line;
	try {
		const result = JSON.parse(out)?.result;
		text = nonEmpty(result?.read?.text);
		line = nonEmpty(result?.matched_line);
	} catch {}
	return {
		matched: true,
		output: text ?? "",
		...line != null ? { matchedLine: line } : {}
	};
}
/**
* One-shot socket client for `pane.focus`, run as `node -e <script> <paneId>`. Resolves the socket the
* way the herdr CLI does without `--session` (`HERDR_SOCKET_PATH`, then `HERDR_SESSION`, then the
* default session, under `$XDG_CONFIG_HOME/herdr` or `~/.config/herdr`), sends one request, and exits 0 only on a `result` envelope — an `error` envelope,
* a refused connection, or silence for 5s exits 1 so `Exec` reports null.
*/
const HERDR_FOCUS_SCRIPT = `
const net = require('node:net'), os = require('node:os'), path = require('node:path')
const dir = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'herdr')
const sock = process.env.HERDR_SOCKET_PATH ||
	(process.env.HERDR_SESSION ? path.join(dir, 'sessions', process.env.HERDR_SESSION, 'herdr.sock') : path.join(dir, 'herdr.sock'))
const c = net.connect(sock)
let buf = ''
const fail = (m) => { process.stderr.write(m + '\\n'); process.exit(1) }
setTimeout(() => fail('timed out waiting for herdr'), 5000)
c.on('error', (e) => fail(String(e.message)))
c.on('connect', () => c.write(JSON.stringify({ id: 'cyber-mux:focus', method: 'pane.focus', params: { pane_id: process.argv[1] } }) + '\\n'))
c.on('data', (d) => {
	buf += d
	const i = buf.indexOf('\\n')
	if (i < 0) return
	const r = JSON.parse(buf.slice(0, i))
	if (r.result) process.exit(0)
	fail(r.error ? r.error.code + ': ' + r.error.message : 'unexpected response')
})
`;
/**
* The pane's workspace and tab, or a throw — so `focus` never issues a workspace/tab switch against a
* pane it couldn't actually resolve.
*/
function parsePaneLocation$2(out, id) {
	const { workspaceId, tabId } = parsePaneRecord(out);
	if (!workspaceId || !tabId) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	return {
		workspaceId,
		tabId
	};
}
/**
* herdr binds a git worktree to a workspace as a first-class record, and that binding is what its UI
* groups a repo's checkouts by. Only `worktree create`/`worktree open` produce it: `git worktree add`
* followed by `workspace create --cwd <checkout>` yields a workspace herdr does not know is a
* worktree at all, left out of the group. Hence this capability — see `WorktreeWorkspaceCapability`
* for what it deliberately does not own.
*
* Every call pins the source repo with `--cwd <primaryRoot>` rather than relying on the caller's
* ambient process cwd (matching how the git adapter always passes `-C <primaryRoot>`), and opens
* with `--no-focus` so spawning never steals the caller's attention.
*/
function herdrWorktreeCapability() {
	return {
		createInWorkspace(exec, opts) {
			const args = [
				"worktree",
				"create",
				"--cwd",
				opts.primaryRoot,
				"--branch",
				opts.branch,
				"--path",
				opts.path
			];
			if (opts.base) args.push("--base", opts.base);
			if (opts.label) args.push("--label", opts.label);
			args.push("--no-focus");
			const out = exec("herdr", args);
			if (!out) throw new Error(withReason(exec, "herdr worktree create failed"));
			const created = parseWorktreeWorkspace(out, "herdr worktree create");
			carryLaunch(exec, created.target, opts.env, opts.launch);
			return created;
		},
		openInWorkspace(exec, opts) {
			const args = [
				"worktree",
				"open",
				"--cwd",
				opts.primaryRoot,
				"--path",
				opts.path
			];
			if (opts.label) args.push("--label", opts.label);
			args.push("--no-focus");
			const out = exec("herdr", args);
			if (!out) throw new Error(withReason(exec, "herdr worktree open failed"));
			const opened = parseWorktreeWorkspace(out, "herdr worktree open");
			carryLaunch(exec, opened.target, opts.env, opts.launch);
			return opened;
		},
		bindings(exec, opts) {
			return parseWorktreeBindings(exec("herdr", [
				"worktree",
				"list",
				"--cwd",
				opts.primaryRoot
			]));
		},
		releaseWorkspace(exec, workspace, opts) {
			if (opts?.group === false) {
				exec("herdr", [
					"workspace",
					"close",
					workspace
				]);
				return;
			}
			if (exec("herdr", [
				"workspace",
				"close",
				workspace,
				"--group"
			]) !== null) return;
			exec("herdr", [
				"workspace",
				"close",
				workspace
			]);
		}
	};
}
/**
* `herdr workspace create` and `herdr tab create` both emit their new root pane at
* `.result.root_pane.pane_id` (a different path than `pane split`'s `.result.pane.pane_id`).
* `label` names the command in error messages (e.g. "herdr workspace create").
*/
function parseRootPaneId(out, label) {
	return parseOpenedPane(out, label, "root_pane");
}
/**
* Every pane herdr emits carries its own `workspace_id` alongside its `pane_id`, on EVERY route —
* `workspace create` (which reports the workspace it just made), `tab create` (the workspace the tab
* was created in), and `pane split` (the workspace the split landed in, i.e. the caller's). Re-verified
* against herdr 0.8.0. That is why the workspace costs no extra call: it rides in on the same output
* the pane id is already read from, so probing for it separately would buy nothing and cost a round
* trip per open.
*
* The pane id is required — a route that cannot name its pane has failed. The workspace is NOT: it
* is read opportunistically and left absent when missing rather than throwing, so a herdr build that
* stops emitting it degrades to "cannot say" instead of breaking `open` outright. Absent is a
* meaning this seam already has (`OpenedPane.workspace`); a hard failure here would be inventing a
* new one for a field no caller is required to use.
*/
function parseOpenedPane(out, label, key) {
	let pane;
	try {
		pane = JSON.parse(out)?.result?.[key];
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	return openedPaneFromRecord(pane, out, label, key);
}
/**
* The `OpenedPane` inside one herdr pane record, split out of `parseOpenedPane` so the relocation
* routes can reuse the validation without reusing the PATH: `pane move` reports its pane one level
* deeper (`result.move_result.pane`) than every creating route does. `path` names where the record
* came from so a failure says which field was missing, and `out` is carried only to quote the
* envelope back.
*/
function openedPaneFromRecord(pane, out, label, path) {
	const paneId = pane?.pane_id;
	if (typeof paneId !== "string" || paneId === "") throw new Error(`${label} output had no result.${path}.pane_id: ${out.slice(0, 200)}`);
	const tab = pane?.tab_id;
	if (typeof tab !== "string" || tab === "") throw new Error(`${label} output had no result.${path}.tab_id: ${out.slice(0, 200)}`);
	const workspace = pane?.workspace_id;
	return typeof workspace === "string" && workspace !== "" ? {
		id: paneId,
		tab,
		workspace
	} : {
		id: paneId,
		tab
	};
}
/**
* The pane a `herdr pane move` answers with, at `result.move_result.pane` — the relocated pane's
* CURRENT identity, which on herdr is not always the one that went in.
*
* Reading it is not bookkeeping: herdr pane ids are WORKSPACE-SCOPED, so a move that crosses a
* workspace boundary rewrites the id (measured live on 0.9.0 — `pane move wRE:p1 --tab wRD:t1`
* answered `wRD:p4`). The old id still RESOLVES afterwards, as an alias that reports the new one, so
* a caller holding it is not obviously broken — it is simply absent from `pane list` (measured),
* which is what makes a stale handle fail silently rather than loudly. This envelope is the only
* place the new id appears.
*/
function parseMovedPane(out, label) {
	let pane;
	try {
		pane = JSON.parse(out)?.result?.move_result?.pane;
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	return openedPaneFromRecord(pane, out, label, "move_result.pane");
}
/**
* `herdr worktree create` and `herdr worktree open` emit the same envelope: the root pane at
* `.result.root_pane.pane_id` (as `workspace create` does), the checkout at
* `.result.worktree.{path,branch}`, and the bound workspace at `.result.workspace.workspace_id`.
* That workspace id IS the binding — the whole reason to route through these instead of plain git.
* `label` names the command in error messages (e.g. "herdr worktree create").
*
* The root pane is read through `parseOpenedPane`, NOT re-parsed here: `root_pane` is the same record
* `workspace create` emits, so it carries the same `tab_id`, and one spelling is what keeps the two
* routes from disagreeing about a field both report. That tab is the region's root tab — what lets a
* caller handed this workspace group or rename it without reaching for the pane id, which would be
* green on tmux and silently broken on herdr.
*/
function parseWorktreeWorkspace(out, label) {
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		throw new Error(`${label} returned unparseable output: ${out.slice(0, 200)}`);
	}
	const result = parsed?.result;
	const target = parseOpenedPane(out, label, "root_pane");
	const workspace = result?.workspace?.workspace_id;
	const path = result?.worktree?.path;
	const branch = result?.worktree?.branch;
	if (typeof path !== "string" || path === "" || typeof branch !== "string" || branch === "") throw new Error(`${label} output had no result.worktree.{path,branch}: ${out.slice(0, 200)}`);
	if (typeof workspace !== "string" || workspace === "") throw new Error(`${label} output had no result.workspace.workspace_id: ${out.slice(0, 200)}`);
	return {
		target,
		worktree: {
			root: resolve(path),
			branch
		},
		workspace
	};
}
/**
* `herdr worktree list` reports every worktree of the repo, each carrying `open_workspace_id` ONLY
* while a workspace is currently open on it. Everything else it reports (branch, linked, prunable)
* is herdr re-reading git — deliberately ignored here; git answers those for every backend.
* Defensive like `listPanes`: a query that cannot be read reports nothing rather than throwing.
*/
function parseWorktreeBindings(out) {
	const bindings = /* @__PURE__ */ new Map();
	if (!out) return bindings;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return bindings;
	}
	const worktrees = parsed?.result?.worktrees ?? [];
	if (!Array.isArray(worktrees)) return bindings;
	for (const entry of worktrees) {
		const path = entry?.path;
		const workspace = entry?.open_workspace_id;
		if (typeof path === "string" && path !== "" && typeof workspace === "string" && workspace !== "") bindings.set(normalizeWorktreePathSync(path), workspace);
	}
	return bindings;
}
/**
* One spelling of `pane read`, taken by `read` for the snapshot AND for its truncation probe — so the
* two differ only in the source and depth they are meant to differ in. `lines` omitted takes herdr's
* own default window for the source.
*/
function paneRead(exec, target, source, lines) {
	const args = [
		"pane",
		"read",
		target.id,
		"--source",
		source
	];
	if (lines != null) args.push("--lines", String(lines));
	return exec("herdr", args) ?? "";
}
/**
* Whether a pane herdr names `cursor` runs Grok Build, decided by cyber-agentkit, which owns harness
* detection. `installedHarnesses()` reports `grok` when the `grok` CLI is on `PATH`, and reports a
* `cursor-agent` only when it is a separate Cursor install: a `cursor-agent` that is the same file as
* `grok` is Grok's installer alias (E-GROK-N1), and `agent` on `PATH` is never accepted (E-GROK-N3).
* So `grok` present and no `cursor` entry is Grok Build; a separate `cursor-agent` keeps the pane
* `cursor`, and so does a machine without the `grok` CLI.
*/
function cursorPaneIsGrok(installed) {
	return installed.some((h) => h.harness === "grok") && !installed.some((h) => h.harness === "cursor");
}
/**
* `herdrMuxAdapter.listPanes`, with the installed-harness probe injectable so a test never scans the
* real `PATH`. The probe runs at most once per listing, and only when a pane reports `cursor`.
*/
function listHerdrPanes(exec, probe = installedHarnesses) {
	const out = exec("herdr", ["pane", "list"]);
	if (!out) return [];
	let panes;
	try {
		panes = JSON.parse(out)?.result?.panes;
	} catch {
		return [];
	}
	if (!Array.isArray(panes)) return [];
	let grok;
	const isGrok = () => grok ??= cursorPaneIsGrok(probe());
	return panes.filter((p) => typeof p?.pane_id === "string").map((p) => {
		const detected = p.agent || void 0;
		const harness = detected === "cursor" && isGrok() ? "grok" : detected;
		const harnessAlias = harness !== detected ? detected : void 0;
		const label = p.label || void 0;
		const agentStatus = toAgentStatus(p.agent_status);
		return {
			id: p.pane_id,
			mux: "herdr",
			floating: false,
			...harness !== void 0 ? { harness } : {},
			...harnessAlias !== void 0 ? { harnessAlias } : {},
			...agentStatus !== void 0 ? { agentStatus } : {},
			...p.cwd !== void 0 ? { cwd: p.cwd } : {},
			...label !== void 0 ? { label } : {}
		};
	});
}
/**
* The agent-wait STATE-SET refusal — what an `AgentLifecycle` backend answers when it has the native
* wait but cannot express the state set the caller asked for.
*
* Its own module rather than a member of `agent.ts` for the reason `floating.ts`/`zoom.ts`/`resize.ts`
* are their own modules: the adapters throw it, and `agent.ts` imports `backend.ts`, which imports
* every adapter — so an adapter reaching into `agent.ts` for the class would close a cycle. The class
* lives here and RIDES OUT on the `cyber-mux/agent` subpath (re-exported by `agent.ts`), because the
* capability it belongs to is that subpath's and deliberately not on the core barrel.
*/
/**
* A wait asked for states the backend's native wait cannot name. Distinct from
* `AgentLifecycleUnsupportedError`, and the distinction is the whole point: that one says *this
* backend has no agent wait at all*; this one says *it has one, and its vocabulary is narrower than
* what you asked for*. Collapsing them would tell a caller on otty to "run it on herdr" when the fix
* is to drop one state from `until`.
*
* **Refused by NAME rather than silently narrowed**, which is the only honest answer available. A
* backend that waits on `idle` alone, handed `until: ['idle', 'blocked']`, has exactly three options:
* wait for `idle` only and return it (a wait that ends on a state the caller did not ask for — the
* plausible-wrong-answer shape), wait for all of them (impossible, there is no flag), or say so. It
* says so.
*
* PORTABLE and exit-code-free by design, the same shape every other seam refusal takes. `backend`
* names the backend, `requested` the set that was asked for, and `supported` the set the backend can
* actually end a wait on — so a caller composes the fix without re-deriving any of it.
*/
var AgentWaitStatesUnsupportedError = class extends Error {
	backend;
	requested;
	supported;
	constructor(backend, requested, supported) {
		super(`${backend} can only end an agent wait on ${supported.join(", ")} — asked for ${requested.join(", ")}`);
		this.backend = backend;
		this.requested = requested;
		this.supported = supported;
		this.name = "AgentWaitStatesUnsupportedError";
	}
};
/**
* Refuse an `until` set a backend's native wait cannot express — the single spelling of the refusal,
* so a second backend with a narrow vocabulary cannot drift into a second message.
*
* Takes the backend NAME rather than the adapter, for `refuseFloatingPane`/`refusePaneZoom`'s reason:
* it is called from inside an adapter method while the adapter object is still being constructed, and
* the name is the only thing the error carries anyway.
*/
function refuseAgentWaitStates(backend, requested, supported) {
	throw new AgentWaitStatesUnsupportedError(backend, requested, supported);
}
/**
* Whether `until` is satisfiable by a backend whose native wait ends on exactly `supported`.
*
* An EMPTY or omitted `until` is satisfiable by construction: the seam defines it as *take the
* backend's own default*, and a backend never restates that default in the command it runs — so there
* is nothing to check. A non-empty set is satisfiable only when every state in it is one the backend
* can end on; a set that names a state the backend cannot reach would otherwise end the wait on a
* state nobody asked for.
*/
function agentWaitStatesSatisfiable(until, supported) {
	if (!until || until.length === 0) return true;
	return until.every((state) => supported.includes(state));
}
/**
* otty backend — detected via `$OTTY_PANE_ID`. Drives otty's CLI through `otty pane <verb> …`
* (https://docs.otty.sh/reference/cli), the same synchronous-CLI shape the other backends use.
*
* otty is a native terminal-centric workspace app with integrated multiplexing (Windows > Tabs >
* Splits > Panes). Its hierarchy maps onto cyber-mux's placement tiers as:
* - **Workspace** → Window (a new window, spawned via `otty open`)
* - **Tab** → Tab (a new tab via `otty tab new`)
* - **Pane** → Pane (a split via `otty pane split`)
*
* The env variable `$OTTY_PANE_ID` carries the caller's pane identity — analogous to `$TMUX_PANE`
* or `$WEZTERM_PANE`. `$OTTY_SOCKET` is the IPC socket path (detection hint only).
*
* Probed from the otty docs only — otty is a GUI-only app not installed in this sandbox, so
* nothing here carries the "verified against a live binary" claim `mux.tmux.ts`/`mux.herdr.ts`
* make; it makes the same honest disclaimer the other GUI-based adapters do.
*
* Real capability shape from the docs:
*
* - **Pane is the terminal unit.** `OTTY_PANE_ID` is the self-identity env var and `LivePane.id`
*   carries a pane id. `--at tab` maps to `otty tab new`; `--at pane:*` maps to `otty pane split`.
* - **Window is the workspace tier.** `otty open` ALWAYS creates a genuinely separate window —
*   there is no `--new-window` flag on it — reported as `OpenedPane.workspace`. It names the window
*   at birth with the documented `--title`.
* - **No `--env` on any route.** Like wezterm/zellij/cmux, env is native at no tier, so every open
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride).
* - **`--cwd` is REAL on `pane split` and unevidenced on `tab new`** (#163) — and the two halves rest
*   on different ground, which is the whole point of splitting them.
*   `/reference/cli` mentions `--cwd` nowhere, and #163 read that silence as a fabricated flag on
*   both routes. It is not: `/agents/orchestration` gives
*   `otty pane split --direction right --cwd "$PWD" --no-focus --json` as a hand-runnable command, so
*   the split route's `--cwd` is documented by otty itself and STAYS. That page also settles what the
*   reference is worth here — it demonstrates two flags (`--cwd`, `--no-focus`) the reference omits,
*   and the reference's window/tab/pane section is prose plus examples with no flag table at all, so
*   it enumerates nothing and its silence proves nothing. Measured 2026-09-08 over all 141 URLs in
*   `docs.otty.sh/sitemap.xml`: `--cwd` and `--no-focus` each occur on exactly ONE page, that one.
*   `tab new` gets no such rescue. Nothing on any of the 141 pages shows a working directory on it —
*   the only `tab new` with flags is `--command`/`--title` — and otty publishes no source to settle
*   it, so the flag is neither evidenced nor disproven. So this route takes the answer that is
*   CORRECT UNDER BOTH READINGS instead of betting on either: `--cwd` is dropped and the directory
*   rides a `cd` on the command line, which works whether or not the flag exists, where sending a
*   flag otty does not take fails EVERY `--at tab` open outright. That is the shape `mux.cmux.ts`
*   landed for the same wall (see `runLaunch`); it is a shell-level cd, so it lands in the tab's
*   shell history and only means anything in a shell pane. If someone with a Mac runs
*   `otty tab new --help` and finds `--cwd`, this route should go back to the native flag.
*   The WORKSPACE tier is unaffected either way: `otty open [path]` takes the directory as a
*   documented POSITIONAL and always did.
* - **Split direction is a VALUE, not a flag.** `otty pane split --direction <right|left|up|down>`;
*   `pane:right`/`pane:down` map to `right`/`down`. There is no `--bottom` in that vocabulary.
* - **Splits CAN be sized** — `otty pane split --size` is documented as the NEW pane's share, so
*   `ratio` (the fraction kept by the ORIGINAL) inverts to `1 - ratio`, the same inversion
*   `mux.cmux.ts` and `mux.wezterm.ts` document. otty's units are a WHOLE PERCENT over a documented
*   10-90 range, not cmux's 0-1 fraction. `canSizeSplits` is true.
* - **Naming a tab happens at birth.** `otty tab new --title` is documented, so `--at tab` names the
*   tab in the creating call instead of a follow-up `rename` — the same fix `open` at the window
*   tier already makes with its own `--title`.
* - **`send-keys` mixes text and key tokens.** `otty pane send-keys --pane <id> -- "text" key:Enter`
*   can do both in one call. We implement `sendText` and `sendKeys` separately per the contract.
* - **No pane-tier `rename`.** The reference scopes the shared verbs as "show, list, new, close,
*   focus, rename (window/tab), move (tab)" and then enumerates what panes have *additionally* —
*   "split, zoom, resize, send-keys, send-text, run, exec, wait, and capture". `rename` is in
*   neither list for `pane`, so this adapter names a tab and REFUSES to name a pane, exactly as
*   `mux.wezterm.ts` does for the same reason.
* - **`otty pane zoom` exists and cannot be driven from the docs.** The reference names the verb once
*   and gives it no flags, no example, and no read-back field, while spelling out the flags of its
*   neighbours `split` and `resize`. An absolute zoom needs a write vocabulary and a state read and
*   the docs supply neither, so `setPaneZoom` refuses BY NAME rather than guessing a flag otty may
*   silently ignore. `otty pane zoom --help` on a real machine settles it; see `setPaneZoom`.
* - **No pane geometry adapter.** `otty panes --json` does not report position, so `regions` is not
*   implementable. `template save` refuses on otty by naming the backend.
* - **A NATIVE agent-lifecycle wait exists, and it is `otty pane wait`** — not the `otty watch:<agent>`
*   issue #134 proposed, whose positional is an agent session id no documented pane read can produce.
*   `pane wait` is pane-selected, blocking, and on an agent pane blocks on what the agent itself
*   reports, so `agentLifecycle` is PRESENT here — otty is the second backend with the capability
*   after herdr. It ends on `idle` alone; see `agentLifecycle` below for the three named limits.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux, wezterm,
*   zellij, and cmux — this backend never binds a worktree to a workspace; callers fall back to
*   plain git plus `open()`.
*/
function createOttyAdapter(deps) {
	const adapter = {
		name: "otty",
		/**
		* `true`. otty's `pane split` documents `--size`, and unlike its sibling `pane resize` (which
		* counts CELLS, and is why `resizePane` stays refused) `--size` is a SHARE of the split region —
		* a unit the seam's `ratio` can be converted into without knowing the region's extent, which is
		* the one thing otty cannot report.
		*
		* The conversion is not the identity, and the direction of it is the whole risk here: `--size` is
		* the NEW pane's share while `ratio` is the fraction kept by the ORIGINAL, so it inverts —
		* see `toOttySize`.
		*
		* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine
		* this was written on, matching the rest of this header.
		*/
		canSizeSplits: true,
		/**
		* `false`, and this is an ADAPTER-WIDE floor: the declaration is one bit covering every tier, so
		* it can only be `true` when no tier steals focus. `tab new` and `open` document no
		* suppress-focus flag, and `from` is honored by focusing the target pane first (`open` below),
		* so an open moves the user twice over.
		*
		* The `pane split` half of that reason is now known to be WRONG and is left standing only
		* because it does not move this bit: `--no-focus` IS real on `pane split` — otty's
		* `/agents/orchestration` runs `otty pane split --direction right --cwd "$PWD" --no-focus
		* --json` — and this adapter does not pass it. Found while settling #163's `--cwd`; acting on it
		* is a behavior change on a different seam member and belongs to its own unit of work (#133 is
		* where this declaration was set).
		*
		* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine
		* this was written on, matching the rest of this header.
		*/
		/**
		* `'restored'`. The old `false` gave two reasons and one of them is gone: `pane split` DOES take
		* `--no-focus` — otty's own `/agents/orchestration` page runs `otty pane split --direction right
		* --cwd "$PWD" --no-focus --json` (issue #172) — while `tab new` and `open` still document none,
		* and `from` is still honored by FOCUSING the anchor pane first because otty's split has no
		* target flag. That anchor move happens before the open runs, so no flag on the open can
		* suppress it.
		*
		* Undoing it is what issue #152 asked for and what this declares. The restore is right whether
		* or not the documented flag behaves as documented: if the new pane does not take focus,
		* re-focusing the caller's own pane is a no-op; if it does, it is the fix.
		*
		* `--no-focus` itself is deliberately NOT passed here — that is #172's change, it needs a Mac to
		* confirm, and an unverified flag would make the outcome depend on being right about a docs
		* read that this behavior does not need.
		*
		* DOCS-READ, not live: otty is macOS/Windows-GUI-only and `live-backends` cannot exercise it
		* (#128).
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			if (opts.ratio != null) assertRatioInRange(opts.ratio);
			return restoringFocus({
				read: () => soleFocusedPane(listOttyPanes(exec), (r) => r.is_focused, (r) => r.id),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const args = ["open"];
					if (opts.label) args.push("--title", opts.label);
					if (opts.cwd) args.push(opts.cwd);
					const out = exec("otty", args);
					if (!out) throw new Error(withReason(exec, "otty open failed"));
					const parsed = parseOttyOutput(out);
					if (!parsed.window_id) throw new Error("otty open did not report the window id");
					const paneId = parsed.pane_id;
					if (!paneId) throw new Error("otty open did not report the initial pane id");
					const opened = openedPane$1(paneId, parsed.tab_id, parsed.window_id);
					runLaunch$2(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const args = ["tab", "new"];
					if (opts.label) args.push("--title", opts.label);
					const out = exec("otty", args);
					if (!out) throw new Error(withReason(exec, "otty tab new failed"));
					const parsed = parseOttyOutput(out);
					const paneId = parsed.pane_id;
					if (!paneId) throw new Error("otty tab new did not report the pane id");
					const opened = openedPane$1(paneId, parsed.tab_id, deps.window);
					runLaunch$2(adapter, exec, opened, opts.env, opts.launch, opts.cwd);
					return opened;
				}
				if (opts.from) adapter.focus(exec, opts.from);
				const args = [
					"pane",
					"split",
					"--direction",
					at === "pane:down" ? "down" : "right"
				];
				if (opts.cwd) args.push("--cwd", opts.cwd);
				if (opts.ratio != null) {
					const { size, requested } = toOttySize(opts.ratio);
					if (size !== requested) process.stderr.write(`otty sizes a split between 10% and 90% — ratio ${opts.ratio} asked for a ${requested}% new pane, so ${size}% was used instead\n`);
					args.push("--size", String(size));
				}
				const out = exec("otty", args);
				if (!out) throw new Error(withReason(exec, "otty pane split failed"));
				const parsed = parseOttyOutput(out);
				const paneId = parsed.pane_id;
				if (!paneId) throw new Error("otty pane split did not report the pane id");
				const opened = openedPane$1(paneId, parsed.tab_id, deps.window);
				if (opts.label) process.stderr.write(`otty cannot name a pane — "${opts.label}" was not set on pane ${opened.id}\n`);
				runLaunch$2(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			});
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				exec("otty", [
					"tab",
					"rename",
					"--tab",
					target.id,
					"--title",
					name
				]);
				return;
			}
			throw new Error(`otty cannot name a pane (only a window or tab) — asked to rename ${target.id}`);
		},
		group() {},
		sendText(exec, target, text) {
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				text
			]);
		},
		sendKeys(exec, target, keys) {
			const keyTokens = keys.map((k) => `key:${toOttyKey(k)}`);
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				...keyTokens
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			exec("otty", [
				"pane",
				"send-keys",
				"--pane",
				target.id,
				"--",
				text,
				"key:Enter"
			]);
		},
		read(exec, target, opts) {
			const args = [
				"pane",
				"capture",
				"--pane",
				target.id
			];
			if (opts?.lines != null) args.push("--lines", String(opts.lines));
			return { text: exec("otty", args) ?? "" };
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("otty", [
				"pane",
				"focus",
				"--pane",
				target.id
			]);
		},
		teardown(exec, target) {
			exec("otty", [
				"pane",
				"close",
				"--pane",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listOttyPanes(exec).some((p) => p.id === target.id);
		},
		isPaneFocused(exec, target) {
			const found = listOttyPanes(exec).find((p) => p.id === target.id);
			if (!found) return void 0;
			return typeof found.is_focused === "boolean" ? found.is_focused : void 0;
		},
		/**
		* REFUSED BY NAME — and for a DIFFERENT reason from cmux's, which is why the two are not
		* collapsed into one note. otty HAS the verb; what it does not have is any documented way to
		* drive it absolutely. No `canZoomPanes` above is the declaration; this is the enforcement.
		*
		* **And the reference is not the whole corpus, which is the first thing #163 established here** —
		* `/agents/orchestration` demonstrates `--cwd` and `--no-focus` on `pane split`, two flags
		* `/reference/cli` omits entirely. So that page was checked for this member too, and it does not
		* mention zoom at ALL: the word appears nowhere on it, and the `otty pane …` commands it runs by
		* hand are `list`, `split`, `run`, `exec`, `capture`, `wait` and `close`. The one page that has
		* been shown to carry flags the reference drops carries nothing for `zoom`.
		*
		* `zoom` is named exactly once on the whole CLI reference — "Panes additionally have `split`
		* (`--direction right|left|up|down`), `zoom`, `resize`, `send-keys`, `send-text`, `run`, `exec`,
		* `wait`, and `capture`" — with no flag list, no example, and no `--on`/`--off`/`--toggle`
		* anywhere on the page. Its neighbors `split` and `resize` get their flags spelled out in that
		* same sentence, so the omission is the docs' own, not a reading failure. Nothing in the docs
		* reports zoom state back either: `otty panes --json` is documented but its row fields never
		* are, and `/reference/keybindings` gives one binding, "Zoom / unzoom split ⌘⇧↩", doing both
		* directions — which HINTS a toggle and settles nothing about the CLI.
		*
		* Both halves of an absolute set are therefore missing: the write, whose vocabulary is unknown,
		* and the read that write would have to be guarded by. Guessing a spelling would ship a flag
		* otty may silently ignore — the exact silent-success failure `mux.cmux.ts` documents on its
		* `resize-pane -Z` shim — and a bare `otty pane zoom` fired blind is the toggle
		* `MuxAdapter.setPaneZoom` exists to refuse to be: it could be asked for "big" and deliver
		* "small". This is `resizePane`'s refusal shape exactly: a backend with the neighbouring
		* primitive but not the fact the seam's verb needs does not get the verb.
		*
		* **One command settles it** on a machine with otty: `otty pane zoom --help`. If it takes an
		* absolute on/off, this becomes a two-line implementation and the declaration flips; if it is a
		* bare toggle, the refusal stands until `otty panes --json` is shown to carry a zoom field. See
		* issue #128 for the missing real-boundary suite that would run it.
		*/
		setPaneZoom() {
			refusePaneZoom("otty");
		},
		/**
		* `undefined` — no documented zoom field on any otty listing, so the backend cannot be asked.
		* Never `false`: otty's own keybinding reference shows a user can zoom a split with ⌘⇧↩, so a
		* `false` here would be a confident lie about a pane they just zoomed. `isPaneFocused`'s wezterm
		* shape, and the same distinction `mux.cmux.ts` draws.
		*
		* This is a docs-read answer like the rest of this file, and it is the half that would change
		* first: if `otty panes --json` turns out to carry a zoom column, this member can answer for
		* real even while `setPaneZoom` stays refused, because a read needs no flag vocabulary.
		*/
		isPaneZoomed() {},
		/**
		* Refused BY NAME, and this is `setPaneZoom`'s refusal one member over rather than a claim that
		* otty cannot relocate panes. It plainly can — the docs publish it as a MOUSE GESTURE ("drag a
		* pane onto the tab strip to move it out into its own new tab", "drag it outside the window to
		* tear it off") and as a right-click menu item ("Move Tab to New Window"). What they do not
		* publish is a way for a program to ask.
		*
		* The CLI reference names `move` for the TAB tier only — "Common subcommands across the three:
		* `show`, `list`, `new`, `close`, `focus`, `rename` (window/tab), `move` (tab)" — with no flag
		* list, no example, and no destination grammar anywhere in the corpus; `/agents/orchestration`,
		* the one page that carries flags the reference drops (`--cwd`, `--no-focus`), names neither
		* verb. So the write vocabulary is unknown and there is no read to verify a guess landed
		* against. A blind guess at a destination flag is exactly what a refusal is for: otty's parser
		* would either fail or, worse, ignore it.
		*
		* RECHECK TRIGGER: `otty tab move --help` and `otty pane --help` on a machine with otty — see
		* issue #128 for the missing real-boundary suite. Absence from a docs page is not evidence a
		* verb does not exist, and this refusal claims only that nothing publishes how to drive one.
		*/
		movePane() {
			refusePaneMove("otty");
		},
		/** Refused BY NAME, for `movePane`'s reason: the break-out is a GUI gesture with no CLI spelling. */
		breakPane() {
			refusePaneBreak("otty");
		},
		listPanes(exec) {
			return listOttyPanes(exec).map((p) => {
				const pane = {
					id: p.id,
					mux: "otty",
					floating: false
				};
				if (p.cwd) pane.cwd = p.cwd;
				if (p.title) pane.label = p.title;
				return pane;
			});
		},
		/**
		* The native agent-lifecycle wait — otty is the SECOND backend to have one, after herdr, and it
		* is a different primitive from the one issue #134 named.
		*
		* **Not `otty watch:<agent> <id>`, which is what #134 proposed and what the earlier verdict on it
		* measured.** That command's positional is an AGENT SESSION id ("the one from Agent History" —
		* `/workflows/cli-usage`), not a pane id; its whole flag table is `--interval-ms`,
		* `--timeout-secs`, `--unknown-timeout-secs`, `-v` with no pane selector; the agent KIND is baked
		* into the verb (`watch:claude` / `watch:codex` / `watch:opencode`); and no documented CLI read
		* maps a pane id to either fact — otty binds them the other way, internally, by process tree
		* (`/agents/supported-agents`). All of that still holds, and it is why `watch:` is not used here.
		*
		* **`otty pane wait` is the one that fits, and it was missed the first time round.** It is
		* pane-selected with the same `--pane <id|index>` every other pane verb takes, it blocks, and on
		* an agent pane the state it blocks on is the AGENT's own:
		*
		* > It exits 0 as soon as the pane is idle. For a pane running a coding agent, idle is what the
		* > agent reports — an agent owns its terminal for its whole life, so "back at a shell prompt"
		* > never happens there. […] A pane that can report neither exits 6 and says so; a timeout exits
		* > 9 naming the panes still busy. — `/workflows/cli-usage`
		*
		* `/agents/orchestration` lists it beside `watch:` for the same job ("Block until a build, a
		* pane, a tab or another agent is idle — `otty pane wait` / `otty watch:<agent>`") and
		* `/agents/skills` says the same in prose. That is `AgentLifecycle`'s contract exactly: native,
		* blocking, per-pane, on a state the backend derives itself — so this capability is PRESENT
		* rather than absent, and no `read()`-polling lookalike is involved.
		*
		* **Three things this cannot do, each named rather than papered over:**
		*
		* 1. **It ends on `idle` and nothing else**, so any `until` naming another state is refused BY
		*    NAME (`refuseAgentWaitStates`). Narrowing it silently would end the wait on a state the
		*    caller did not ask for.
		* 2. **Exit codes are invisible through the `Exec` seam.** otty distinguishes satisfied (0) from
		*    no-reportable-state (6), no-such-pane (4) and timeout (9) by exit code alone, and `Exec`
		*    returns `string | null` with no code. So this tells satisfied from not-satisfied — the
		*    distinction the seam needs — and folds the three failures into one throw whose message
		*    carries otty's own words via `withReason`. It does NOT branch on `exec.lastError`: that is
		*    documented diagnostic-only and a runner is free never to set it, so a guard keyed on it
		*    would be a live no-op.
		* 3. **A pane with NO agent answers `idle` when its shell is at a prompt.** That is a real
		*    divergence from herdr, which throws `agent_not_found`, and it cannot be guarded here: the
		*    "which agent sits in which" read `/agents/orchestration` credits to `otty pane list` has no
		*    documented output schema anywhere in the 141 pages, so there is no field to check. A caller
		*    that waits on a pane it did not start an agent in gets shell-idle under an agent name.
		*
		* Read off otty's documented CLI over all 141 URLs in `docs.otty.sh/sitemap.xml`, measured
		* 2026-09-08 — NOT verified against a live binary, matching this file's header. #128 tracks the
		* missing real-boundary suite; one `otty pane wait --help` on a Mac settles the flag table.
		*/
		agentLifecycle: { waitForState(exec, target, opts) {
			if (!agentWaitStatesSatisfiable(opts.until, OTTY_WAIT_STATES)) refuseAgentWaitStates(adapter.name, opts.until ?? [], OTTY_WAIT_STATES);
			const args = [
				"pane",
				"wait",
				"--pane",
				target.id
			];
			if (opts.timeoutMs != null) args.push("--timeout-secs", String(toOttyTimeoutSecs(opts.timeoutMs)));
			if (exec("otty", args) === null) throw new Error(withReason(exec, `otty pane wait did not reach idle for pane ${target.id}`));
			return "idle";
		} }
	};
	return withJumpHistory(adapter);
}
createOttyAdapter({});
function parseOttyOutput(out) {
	try {
		return JSON.parse(out);
	} catch {
		return {};
	}
}
function listOttyPanes(exec) {
	const out = exec("otty", ["panes", "--json"]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	const panes = [];
	for (const p of parsed) if (p?.pane_id) panes.push({
		id: p.pane_id,
		title: p.title,
		cwd: p.cwd,
		is_focused: p.is_focused
	});
	return panes;
}
function openedPane$1(paneId, tabId, window) {
	const opened = {
		id: paneId,
		tab: tabId ?? paneId
	};
	if (window) opened.workspace = window;
	return opened;
}
/**
* Run the caller's launch command in the freshly opened space, carrying whatever the route could not
* set natively.
*
* `cwd` is passed by the `tab` route ALONE — the one route with no working-directory flag to send
* (the header says why). The other two routes pass none, and for the same reason: they already set
* the directory natively — `pane split --cwd`, and `otty open [path]`'s positional — so a `cd` there
* would push into shell history a directory the pane is already in.
*
* Both compensations — the env prefix and the `cd` — and the order they compose in are
* `launchFallback`'s (`env-fallback.ts`); this route hands it what it lost and submits what comes
* back. `mux.cmux.ts` calls the same function for the same reason, which is why the rule lives there
* and not here.
*/
function runLaunch$2(adapter, exec, target, env, launch, cwd) {
	const fallback = launchFallback(env, launch, cwd);
	if (fallback.kind === "dropped") process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this otty pane — otty has no --env flag on pane split/tab new/open
`);
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The `AgentStatus` values `otty pane wait` can end a wait on — exactly one.
*
* otty's own state vocabulary is wider than this (its hooks report `processing | idle | awaiting`, per
* `/reference/cli`; `/vt/osc/osc-26` spells the same report a second way as
* `running | awaiting-approval | finished`, an inconsistency inside otty's own docs that nothing here
* has to resolve). None of that is reachable: `pane wait` takes no `--until`, and the only end
* condition any page states for it is idle. So this is what the WAIT can promise, not what otty knows.
*/
const OTTY_WAIT_STATES = ["idle"];
/**
* The seam's `timeoutMs` as otty's `--timeout-secs`, rounded UP and floored at one second.
*
* Both halves guard the same failure, and it is the one that matters: `--timeout-secs 0` is otty's
* spelling for *wait forever*, which is what OMITTING `timeoutMs` already means at the seam. So a
* sub-second bound must never round to 0 — that would silently convert a caller's bounded wait into an
* unbounded one, in a command that blocks. Rounding up costs at most 999ms of extra patience;
* rounding down costs the timeout entirely.
*
* The granularity loss is otty's, not this adapter's: herdr's `--timeout` takes milliseconds and is
* passed through verbatim.
*/
function toOttyTimeoutSecs(timeoutMs) {
	return Math.max(1, Math.ceil(timeoutMs / 1e3));
}
/** otty's documented `--size` range on `pane split`: a whole percent, 10 through 90. */
const OTTY_MIN_SIZE = 10;
const OTTY_MAX_SIZE = 90;
/**
* The seam's `ratio` as otty's `--size`, plus what was asked for before the range clamp.
*
* Two conversions, both of which are silent wrong-sized panes when wrong:
*
* - **The inversion.** `ratio` is the fraction kept by the ORIGINAL pane; otty's `--size` is *"the
*   NEW pane's share"*, so the value passed is `1 - ratio`. That is the same direction `mux.cmux.ts`
*   (`--size`) and `mux.wezterm.ts` (`--percent`) already document, and the OPPOSITE of herdr's
*   `--ratio`, which sizes the original and passes through verbatim.
* - **The units.** cmux takes a 0-1 fraction; otty documents a whole percent over the range 10-90,
*   so this scales and rounds like `toWeztermSize` and then clamps into otty's range. A ratio
*   outside `0 < ratio < 1` is refused by the seam's own guard before either happens.
*
* The clamp is reported back so the caller can be told (see `open`): otty rejects a `--size` outside
* 10-90, so a ratio like `0.95` has no faithful rendering — the choice is a near miss it is told
* about, or a split that does not open at all.
*
* Read off otty's documented CLI, NOT verified against a live binary — no otty on the machine this
* was written on, matching this file's header. #128 tracks the missing live suite.
*/
function toOttySize(ratio) {
	assertRatioInRange(ratio);
	const requested = Math.round((1 - ratio) * 100);
	return {
		requested,
		size: Math.min(OTTY_MAX_SIZE, Math.max(OTTY_MIN_SIZE, requested))
	};
}
/**
* The core key vocabulary's otty spelling. otty uses PascalCase key names: Enter, Tab, Escape, etc.
*/
const OTTY_KEY_RENAMES = { "C-c": "Ctrl+c" };
function toOttyKey(key) {
	return OTTY_KEY_RENAMES[key] ?? key;
}
/**
* rmux backend — an async Rust reimplementation of the tmux command language (`Helvesec/rmux`),
* detected via `$RMUX`.
*
* **A near-copy of `mux.tmux.ts`, on purpose.** rmux reimplements ~90 commands under tmux's own
* names, flags, target syntax and `#{…}` format vocabulary, so the argv this adapter emits is
* tmux's argv with a different binary in front of it. The alternative — one shared implementation
* parameterized by binary name — was considered and REJECTED; the reasoning is in the ADR log
* (`.agents/spec/design/decisions`, `136-rmux-adapter`). The short form: rmux is a separate project
* that TRACKS tmux rather than a tmux version, so every future divergence would land as a
* conditional inside the tmux adapter, which is the seam's own argument against emulation; and the
* two already differ in the one member that matters most here (`canFloatPanes`), whose long
* justification on each side is about a *different binary's* command set. A shared file could not
* carry both verification claims honestly, and this repo's comments are verification claims.
*
* **Probed against a live binary — rmux 0.10.0, 2026-08-26**, on an isolated socket
* (`rmux -L … new-session -d`), not read off documentation. Every claim below that says "verified"
* names a command that was actually run. What was NOT covered: nothing was driven on Windows or
* macOS (rmux runs natively on both, and that portability is the strategic reason this backend
* exists), and no rmux version other than 0.10.0 was exercised.
*/
/**
* The rmux window user option `MuxOpenOptions.workspaceGroup` is stored in — the same `@`-prefixed
* user option tmux uses, because rmux implements tmux's user-option mechanism unchanged.
*
* Verified live on 0.10.0: `set-option -w -t @0 @cm_ws grp1` then `list-windows -F '#{@cm_ws}'`
* read `grp1` back, and `list-windows -f '#{==:#{@cm_ws},grp1}'` filtered SERVER-SIDE to that
* window. Both halves matter — the read alone would leave the filter a docs claim.
*
* Deliberately the SAME option name as tmux's (`TMUX_WORKSPACE_GROUP_OPTION`), not a namespaced
* twin: the tag identifies a cyber-mux workspace group, and the two backends never share a server,
* so a second spelling would buy nothing and cost a way for the two to drift. Named here rather
* than spelled at each use so this adapter's write side and every read side cannot drift.
* Server-lifetime, like every window: it dies with the rmux daemon, along with the windows it tags.
*/
const RMUX_WORKSPACE_GROUP_OPTION = "@cm_ws";
/**
* The rmux window user option a grouped window's OWN name is stored in — the name the caller gave
* the tab, beside the group id, because rmux inherits tmux's single `window_name` field and so
* inherits the problem it creates.
*
* See `TMUX_TAB_NAME_OPTION` in `mux.tmux.ts` for the full argument; it transfers intact, because
* the constraint is tmux's data model and rmux reimplements that model. In brief: a caller that
* composes a display name out of a tab's name (`pool - editor`) has destroyed `editor`, splitting
* on the separator is ambiguous, and reading the display name verbatim re-prefixes it on every
* round trip. So the original is stored here and read back from here.
*
* Verified live on 0.10.0 alongside the group tag: `set-option -w -t @0 @cm_tab editor` read back
* through `display-message -p -t %1 '#{@cm_tab}'` as `editor`.
*/
const RMUX_TAB_NAME_OPTION = "@cm_tab";
/** rmux backend — detected via `$RMUX`. */
const rmuxMuxAdapter = withJumpHistory({
	name: "rmux",
	canSizeSplits: true,
	/**
	* Every route passes `-d`, so no open moves the attached client — the same answer tmux gives, and
	* for the same reason, since rmux reimplements tmux's command language and inherits the behavior
	* along with the flag. Verified live on 0.10.0 rather than inherited from that resemblance, on an
	* isolated socket: a bare `split-window` in a session focused on `%0` left `%1` active, `-d` left
	* focus on `%0`, and `-P -F` printed the new id either way. `new-window -d` was already here.
	*
	* There is no focus move to undo on top of that, as on tmux: `-t` targets the pane to split
	* directly, so rmux never has to VISIT a pane to choose it. And no third route to cover — rmux has
	* no `new-pane`, so `pane:float` is refused before any command is issued.
	*/
	/**
	* `true` — `resize-pane -Z`, inherited from tmux's command language along with the rest of it, and
	* verified live on 0.10.0 rather than assumed from the resemblance: `resize-pane (resizep)
	* [-DLMRTUZ] …` in the usage line, and driving `-Z` against a three-pane window on an isolated
	* socket flipped `#{window_zoomed_flag}` and grew `#{pane_width}` from 40 to 80. `-Z` on a window
	* already zoomed on a DIFFERENT pane just unzooms it, exactly as tmux's does, which is why
	* `setPaneZoom` selects the pane first.
	*/
	canZoomPanes: true,
	/**
	* `true` for both, and re-measured on a live rmux 0.10.0 rather than inherited from the command
	* language it shares with tmux: `move-pane -d -h -s %1 -t %2` carried %1 into @1 and left the
	* client on @0, and `break-pane -d -s %1 -P -F` answered `@2 %1`. The `-s` source is honored as
	* named on both — no ACTIVE-pane trap, unlike `resize-pane -Z`.
	*/
	canMovePanes: true,
	canBreakPanes: true,
	/**
	* `'preserved'`, not merely "restored": every creating route passes `-d`, and `-t` names the pane
	* to split directly, so nothing has to VISIT a pane to choose a target. Nothing moves at any
	* instant — the strongest of the three values, and the same one tmux earns for the same reason.
	*/
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const window = at === "workspace" || at === "tab";
		if (at === "pane:float") refuseFloatingPane(rmuxMuxAdapter.name);
		const env = opts.env ? Object.entries(opts.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : [];
		const group = window && opts.workspaceGroup != null;
		const format = "#{pane_id}	#{window_id}";
		let args;
		if (window) args = [
			"new-window",
			"-d",
			...env,
			"-c",
			opts.cwd,
			"-P",
			"-F",
			format
		];
		else {
			const from = opts.from ? ["-t", opts.from.id] : [];
			const size = opts.ratio != null ? ["-l", toRmuxSize(opts.ratio)] : [];
			args = [
				"split-window",
				"-d",
				at === "pane:down" ? "-v" : "-h",
				...from,
				...size,
				...env,
				"-c",
				opts.cwd,
				"-P",
				"-F",
				format
			];
		}
		if (window && opts.label) args.splice(1, 0, "-n", opts.label);
		const out = exec("rmux", args);
		if (!out) throw new Error(withReason(exec, `rmux ${args[0]} failed`));
		const [pane, windowId] = splitOpenReport$1(out, args[0]);
		const target = {
			id: pane,
			tab: windowId
		};
		if (group && windowId) rmuxMuxAdapter.group(exec, { id: windowId }, opts.workspaceGroup);
		if (!window && opts.label) rmuxMuxAdapter.rename(exec, target, "pane", opts.label);
		if (opts.launch) rmuxMuxAdapter.submit(exec, target, opts.launch);
		return target;
	},
	rename(exec, target, tier, name) {
		if (tier === "tab") {
			exec("rmux", [
				"rename-window",
				"-t",
				target.id,
				name
			]);
			return;
		}
		exec("rmux", [
			"select-pane",
			"-t",
			target.id,
			"-T",
			name
		]);
	},
	group(exec, target, group, name) {
		exec("rmux", [
			"set-option",
			"-w",
			"-t",
			target.id,
			RMUX_WORKSPACE_GROUP_OPTION,
			group
		]);
		if (name !== void 0) exec("rmux", [
			"set-option",
			"-w",
			"-t",
			target.id,
			RMUX_TAB_NAME_OPTION,
			name
		]);
	},
	sendText(exec, target, text) {
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			"-l",
			text
		]);
	},
	sendKeys(exec, target, keys) {
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			...keys.map(toRmuxKey)
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			exec("rmux", [
				"send-keys",
				"-t",
				target.id,
				"Enter"
			]);
			return;
		}
		rmuxMuxAdapter.sendText(exec, target, text);
		exec("rmux", [
			"send-keys",
			"-t",
			target.id,
			"Enter"
		]);
	},
	read(exec, target, opts) {
		const text = capturePane$1(exec, target, opts?.lines);
		if (!opts?.truncation) return { text };
		if (opts.lines === "all") return {
			text,
			truncated: false
		};
		return {
			text,
			truncated: isReadTruncated(text, capturePane$1(exec, target, (opts.lines ?? 0) + 1))
		};
	},
	waitForOutput(exec, target, opts) {
		return pollForOutput(rmuxMuxAdapter, exec, target, opts);
	},
	focus(exec, target) {
		const { sessionName, windowId } = parsePaneLocation$1(exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{session_name} #{window_id}"
		]), target.id);
		exec("rmux", [
			"switch-client",
			"-t",
			sessionName
		]);
		exec("rmux", [
			"select-window",
			"-t",
			windowId
		]);
		exec("rmux", [
			"select-pane",
			"-t",
			target.id
		]);
	},
	teardown(exec, target) {
		exec("rmux", [
			"kill-pane",
			"-t",
			target.id
		]);
	},
	paneExists(exec, target) {
		if (exec("rmux", [
			"has-session",
			"-t",
			target.id
		]) !== null) return true;
		return (exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}"
		]) ?? "").split("\n").includes(target.id);
	},
	isPaneFocused(exec, target) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{pane_active} #{window_active} #{session_attached}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, paneActive, windowActive, sessionAttached] = line.split(" ");
		if (paneActive === void 0 || windowActive === void 0 || sessionAttached === void 0) return void 0;
		return paneActive === "1" && windowActive === "1" && sessionAttached !== "0";
	},
	/**
	* `resize-pane -Z`, tmux's toggle under tmux's name — so this is `mux.tmux.ts`'s `setPaneZoom`
	* verbatim in shape, and every step of it was re-measured on a live rmux 0.10.0 rather than carried
	* over: with `%1` zoomed, `resize-pane -Z -t %2` left every pane at `z=0` and `%1` still active
	* (the zoom follows the ACTIVE pane, not the named one), while `select-pane -t %2` unzoomed the
	* window and moved the active pane, after which `-Z -t %2` zoomed `%2` to the full 80 columns.
	*
	* The state is read first because the seam's member is absolute and rmux's verb is a toggle; the
	* unzoom path needs no `select-pane`, since the guard has already established that this pane is
	* the zoomed one and therefore the active one.
	*/
	setPaneZoom(exec, target, zoomed) {
		if (rmuxMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (zoomed && exec("rmux", [
			"select-pane",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `rmux could not select pane ${target.id}`));
		if (exec("rmux", [
			"resize-pane",
			"-Z",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `rmux could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
	},
	/**
	* `#{window_zoomed_flag}` AND `#{pane_active}`, for tmux's reason and confirmed on rmux 0.10.0
	* rather than inherited: the flag is per WINDOW and read `1` on all three panes of a zoomed window,
	* so the pane that is actually big is the window's ACTIVE one and the per-pane answer is the
	* conjunction.
	*
	* Read out of the `list-panes -a` listing `isPaneFocused` already uses rather than
	* `display-message -p -t <pane>`, which answers a pane that no longer exists with a blank line and
	* exit code 0 — indistinguishable from a real answer whose fields did not expand. A missing LINE is
	* unambiguous, and `undefined` is then the honest report rather than a false `false`.
	*
	* `#{session_attached}` is deliberately not part of this, unlike `isPaneFocused`'s answer: a pane
	* is zoomed in its window whether or not any client is looking.
	*/
	isPaneZoomed(exec, target) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{window_zoomed_flag} #{pane_active}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, zoomedFlag, paneActive] = line.split(" ");
		return zoomedFlag === "1" && paneActive === "1";
	},
	/**
	* `move-pane -s <src> -t <dst>` with `-h`/`-v` for the side — tmux's spelling, driven on rmux
	* 0.10.0 rather than assumed from it. `-d` keeps the attached client where it is; measured, a
	* `-d` move left both the client's window and the destination's active pane untouched, while
	* without it rmux follows the pane.
	*
	* The re-read afterwards is `mux.tmux.ts`'s, for the same reason: rmux's `move-pane` has no
	* `-P`/`-F`, so the window the pane landed in must be asked for, and asking confirms the pane
	* survived.
	*/
	movePane(exec, target, destination, side) {
		if (exec("rmux", [
			"move-pane",
			"-d",
			side === "down" ? "-v" : "-h",
			"-s",
			target.id,
			"-t",
			destination.id
		]) === null) throw new Error(withReason(exec, `rmux could not move pane ${target.id} to ${destination.id}`));
		return rmuxPaneLocation(exec, target.id, "move");
	},
	/**
	* `break-pane -s <src> -P -F`, which reports the pane and its new window in one call. Driven on
	* 0.10.0: `break-pane -d -s %1` answered `@1 %1`, and a second break of the now-lone %1 answered
	* `@1 %1` again — the same no-op tmux makes, which is why the seam declares that difference from
	* herdr and wezterm rather than normalizing it.
	*
	* `at` is ignored for tmux's reason and not as an oversight: rmux has no workspace tier, so both
	* tiers collapse onto a new Window, and the returned `OpenedPane` reports no `workspace` so a
	* caller sees the collapse.
	*/
	breakPane(exec, target, _at) {
		const out = exec("rmux", [
			"break-pane",
			"-d",
			"-s",
			target.id,
			"-P",
			"-F",
			"#{pane_id} #{window_id}"
		]);
		if (!out) throw new Error(withReason(exec, `rmux could not break out pane ${target.id}`));
		const [pane, window] = out.trim().split(" ");
		if (!pane || !window) throw new Error(`rmux break-pane did not report the pane and window of ${target.id}`);
		return {
			id: pane,
			tab: window
		};
	},
	/**
	* Tab-separated, not space — the same rule `describeRmuxRegion` follows, and for the same reason:
	* `pane_current_path` and `pane_title` can both contain spaces, so a space-separated format makes
	* both fields unrecoverable (`my worker` and `/repo/my dir` cannot be told apart by a space). A tab
	* can appear in neither id nor command, and the two free-text fields are separated by one.
	*/
	listPanes(exec) {
		const out = exec("rmux", [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}	#{pane_current_command}	#{pane_current_path}	#{pane_title}	#{host}"
		]);
		if (!out) return [];
		return out.split("\n").filter(Boolean).map((line) => {
			const [id, , cwd, title, host] = line.split("	");
			const pane = {
				id: id ?? "",
				mux: "rmux",
				floating: false
			};
			if (cwd) pane.cwd = cwd;
			const label = paneLabel$1(title, host);
			if (label) pane.label = label;
			return pane;
		}).filter((p) => p.id !== "");
	},
	regions: {
		describeRegion(exec, target) {
			return describeRmuxRegion(exec, target.id);
		},
		/**
		* `resize-pane -x/-y` in CELLS, never `-x <percent>`. rmux reads a percentage against the WINDOW
		* exactly as tmux does, while the seam's `ratio` is a fraction of the pane's own SPLIT REGION —
		* the same number only in a two-pane window, so a nested layout would be sized against the wrong
		* denominator. PROBED rather than inherited from the tmux adapter, because that is this backend's
		* rule (see the header): on rmux 0.10.0 in a 200-column window, `-x 60%` produced a 120-column
		* pane — 60% of the window — with the region's own split at a different fraction entirely.
		*
		* Verified against a live rmux 0.10.0 (`mux.rmux.integration.test.ts`): `-x` sizes the target pane
		* and its sibling absorbs the difference, `-y` does the same on a stacked split, and a resize
		* inside a nested region leaves the outer divider where it was — every case matching tmux 3.7c's
		* behavior number for number, which is what makes the shared `toRmuxResizeCells` arithmetic honest
		* rather than assumed.
		*/
		resizePane(exec, target, ratio) {
			const split = enclosingSplit(describeRmuxRegion(exec, target.id), target.id);
			if (!split) throw new Error(`rmux pane ${target.id} is the only pane in its region — there is no split to resize`);
			const flag = split.direction === "right" ? "-x" : "-y";
			if (exec("rmux", [
				"resize-pane",
				"-t",
				target.id,
				flag,
				String(toRmuxResizeCells(split, ratio))
			]) === null) throw new Error(withReason(exec, `rmux could not resize pane ${target.id}`));
		},
		/**
		* rmux has NO workspace tier — `workspace` and `tab` both collapse onto a Window — so a workspace
		* is not a fact this backend holds. What it holds is the grouping TAG the walk wrote
		* (`MuxOpenOptions.workspaceGroup`, stored in a window user option), so the read here is
		* literally *"which windows carry this group id"*.
		*
		* The tag, never the label. `list-windows -a` spans SESSIONS, so a bare name match would
		* over-collect a same-named window from another session, and taking the workspace off a
		* `<workspace> - <tab>` label is unsound in the first place (`acme - beta - main` splits two ways,
		* both legal). `-f '#{==:#{@cm_ws},<id>}'` keys on what actually identifies the group, filtered
		* server-side — verified live on rmux 0.10.0, which is the half a docs read could not settle.
		*
		* A window with NO tag is a workspace of ONE: the honest answer for a window nobody grouped, and
		* it costs no further call — the caller's own window is the whole workspace.
		*/
		describeWorkspace(exec, target) {
			const out = exec("rmux", [
				"display-message",
				"-p",
				"-t",
				target.id,
				`#{window_id}\t#{${RMUX_WORKSPACE_GROUP_OPTION}}\t#{${RMUX_TAB_NAME_OPTION}}\t#{window_name}`
			]);
			if (!out) throw new Error(withReason(exec, `rmux could not resolve the workspace around pane ${target.id}`));
			const [windowId, group, ownName, ...nameParts] = out.split("\n")[0].split("	");
			if (!windowId) throw new Error(`rmux did not report the window around pane ${target.id}`);
			if (!group) return [rmuxTab(exec, windowId, ownName, nameParts.join("	"))];
			const listed = exec("rmux", [
				"list-windows",
				"-a",
				"-F",
				`#{window_id}\t#{${RMUX_TAB_NAME_OPTION}}\t#{window_name}`,
				"-f",
				`#{==:#{${RMUX_WORKSPACE_GROUP_OPTION}},${group}}`
			]);
			if (!listed) throw new Error(withReason(exec, `rmux could not enumerate the windows grouped as ${group}`));
			const tabs = listed.split("\n").filter(Boolean).map((line) => line.split("	")).filter(([id]) => Boolean(id)).map(([id, own, ...rest]) => rmuxTab(exec, id, own, rest.join("	")));
			if (tabs.length === 0) throw new Error(`rmux reported no windows grouped as ${group}`);
			return tabs;
		}
	}
});
/**
* One window, read as a tab: its id, the tab's OWN name, and its region's geometry.
*
* `ownName` is what `group` stored (`RMUX_TAB_NAME_OPTION`) and it WINS, because `windowName` is the
* display name — on a grouped window that is the composed `pool - editor`, whose `editor` rmux's
* single name field no longer holds. Reporting the display name instead would compound the prefix on
* every capture/apply round trip (`pool - pool - editor`), and splitting it back apart is the unsound
* parse the option exists to refuse.
*
* The window name is the FALLBACK, not a second guess: a window carrying no stored name is one nobody
* composed a display name for, so its name already IS its own name.
*/
function rmuxTab(exec, windowId, ownName, windowName) {
	const tab = {
		id: windowId,
		panes: describeRmuxRegion(exec, windowId)
	};
	const label = ownName || windowName;
	if (label) tab.label = label;
	return tab;
}
/**
* Every pane of the region `id` names, with its rectangle. `id` is a pane id (that pane's own window)
* or a window id (that window) — `list-panes -t` resolves both, which is what lets the region read and
* the workspace read share one query instead of two that could drift apart.
*
* `-t` scopes `list-panes` to ONE window — the region tier, which is what capture captures. Without
* `-a`, so this never reaches the panes of some other window.
*
* `#{pane_left}`/`#{pane_top}` are window-relative, and the widths exclude the divider column rmux
* draws between panes — both verified live on 0.10.0, where an 80x24 window split side by side
* reported `%0 0 0 39 24` and `%1 40 0 40 24` (39 + 40 = 79, not 80). That is exactly what
* `RegionPane.rect` documents, so nothing is adjusted here. The check is not a formality: a backend
* that INCLUDED the divider would silently shift every rect a captured template stores.
*
* Tab-separated, not space: `pane_current_path` and `pane_title` can both contain spaces, and
* splitting a path on spaces is how a directory with one in it silently becomes the wrong pane.
*/
function describeRmuxRegion(exec, id) {
	const out = exec("rmux", [
		"list-panes",
		"-t",
		id,
		"-F",
		"#{pane_id}	#{pane_left}	#{pane_top}	#{pane_width}	#{pane_height}	#{pane_current_path}	#{pane_title}	#{host}"
	]);
	if (!out) throw new Error(withReason(exec, `rmux could not describe the region around pane ${id}`));
	const panes = [];
	for (const line of out.split("\n").filter(Boolean)) {
		const [paneId, left, top, width, height, cwd, title, host] = line.split("	");
		if (!paneId) continue;
		const pane = {
			id: paneId,
			rect: {
				x: Number(left),
				y: Number(top),
				width: Number(width),
				height: Number(height)
			}
		};
		if (cwd) pane.cwd = cwd;
		const label = paneLabel$1(title, host);
		if (label) pane.label = label;
		panes.push(pane);
	}
	if (panes.length === 0) throw new Error(`rmux reported no panes in the region around pane ${id}`);
	return panes;
}
/**
* An rmux pane's label — its title, unless that title is the hostname rmux handed it.
*
* **rmux has no "unset title"**, exactly as tmux has none: it defaults `pane_title` to the hostname
* (verified live on 0.10.0 — every pane of a fresh session reported the machine's hostname, and
* `#{host}` reported the same string). Exporting that would label them all alike, and that label
* would then resolve to every pane in the session — ambiguity manufactured out of nothing. A title
* that differs from the host is one someone set (cyber-mux's own `select-pane -T` among them), so it
* is the author's and survives.
*
* One home for the rule, called by BOTH reads — `listPanes` (which a name resolves against) and
* `describeRmuxRegion` (which a capture exports). Two spellings of a heuristic this load-bearing is
* how the listing and the capture come to disagree about which panes are named.
*/
function paneLabel$1(title, host) {
	return title && title !== host ? title : void 0;
}
/**
* The `-P -F '#{pane_id}\t#{window_id}'` report EVERY open asks for, split back into its two ids.
* Tab-separated because neither id can contain a tab.
*
* A report that does not carry both throws rather than returning half an answer: the window is the
* pane's tab, which `OpenedPane.tab` promises is always present, and it is also what a grouping open
* tags. Guessing either would be worse than failing — a caller would name or group nothing and never
* learn it.
*/
function splitOpenReport$1(out, command) {
	const [pane, windowId] = out.split("	");
	if (!pane || !windowId) throw new Error(`rmux ${command} did not report the new pane's id and window id`);
	return [pane, windowId];
}
/**
* Where a pane lives NOW, as the `OpenedPane` a relocation has to answer with — the read `move-pane`
* cannot give, because rmux's has no `-P`/`-F` to report through. `mux.tmux.ts`'s `tmuxPaneLocation`
* one binary over.
*
* Server-wide `list-panes -a` rather than `display-message -p`, which answers a pane that no longer
* exists with a blank line and exit code 0 — a move that silently lost its pane would read as a
* successful one. A missing LINE is unambiguous and throws.
*/
function rmuxPaneLocation(exec, id, verb) {
	const line = (exec("rmux", [
		"list-panes",
		"-a",
		"-F",
		"#{pane_id} #{window_id}"
	]) ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`rmux could not resolve pane ${id} after the ${verb}`);
	const [, windowId] = line.split(" ");
	if (!windowId) throw new Error(`rmux did not report a window for pane ${id} after the ${verb}`);
	return {
		id,
		tab: windowId
	};
}
/**
* The seam's `ratio` as the CELL count `resize-pane -x/-y` wants for the target pane — rmux's copy of
* the tmux adapter's `toTmuxResizeCells`, for the header's reason.
*
* Computed through the SECOND side rather than the target directly, because that is the definition
* `ratioOf` (`region-tree.ts`) reads a live split back with, and a write that used the other formula
* would not round-trip: rmux eats a column for the divider exactly as tmux does (probed on 0.10.0 —
* a 200-column window splits into 119 + 80), so `first / (first + second)` and `1 - second / total`
* disagree by that column. The divider is MEASURED rather than assumed to be one, so nothing here
* depends on that probe staying true.
*/
function toRmuxResizeCells(split, ratio) {
	assertRatioInRange(ratio);
	const second = Math.round((split.targetIsFirst ? 1 - ratio : ratio) * split.extent);
	if (!split.targetIsFirst) return second;
	const divider = split.extent - split.targetExtent - split.otherExtent;
	return split.extent - divider - second;
}
/**
* `ratio` is the fraction kept by the ORIGINAL pane; rmux's `-l` sizes the NEW one, exactly as tmux's
* does. So this INVERTS — `1 - ratio`. The direction was PROBED rather than inherited from the tmux
* adapter: on rmux 0.10.0, `split-window -h -l 30%` in an 80-column window left the original at 55
* columns and gave the new pane 24, which is the new pane taking the 30%. Reading the inversion off
* the sibling adapter is how a shared-by-assumption number comes out silently backwards — a 0.333
* template would size the original pane at 67%.
*
* Percent rather than cells: rmux takes `-l` as either, and a percentage is the only form that means
* the same thing without first querying the region's size.
*/
function toRmuxSize(ratio) {
	assertRatioInRange(ratio);
	return `${Math.round((1 - ratio) * 100)}%`;
}
/**
* The core vocabulary's rmux spelling. Exactly one member differs, and it was PROBED against the live
* binary rather than inherited from `TMUX_KEY_RENAMES`: rmux has no `Backspace` key name, so it falls
* through to tmux's unrecognized-token behavior and TYPES the word. Verified on 0.10.0 —
* `send-keys 'echo DEFX'` then `send-keys Backspace` produced the line `echo DEFXBackspace`, while
* the same sequence with `BSpace` produced `echo DEF`. So rmux's name for that key is `BSpace`, and
* the rename is real behavior on this binary rather than a claim carried over from tmux(1).
*
* Deliberately a rename table, NOT a validation table: a token outside the core is forwarded
* verbatim (the contract), so this must not reject what it does not recognize. Keeping a full rmux
* key list here would make the passthrough a second vocabulary to maintain.
*/
const RMUX_KEY_RENAMES = { Backspace: "BSpace" };
/**
* One spelling of the capture, taken by `read` for the snapshot AND for the one-row-deeper truncation
* probe — so the two differ in exactly the number they disagree about and nothing else. `lines`
* omitted is rmux's own default window: the visible screen, with no `-S` at all.
*/
function capturePane$1(exec, target, lines) {
	const args = [
		"capture-pane",
		"-p",
		"-t",
		target.id
	];
	if (lines === "all") args.push("-S", "-");
	else if (lines != null) args.push("-S", `-${lines}`);
	return exec("rmux", args) ?? "";
}
function toRmuxKey(key) {
	return RMUX_KEY_RENAMES[key] ?? key;
}
/**
* `rmux list-panes -a -F '#{pane_id} #{session_name} #{window_id}'` lists every pane server-wide.
* Resolving fails — no line's pane id matches `id` — when the pane no longer exists in the backend,
* and that must throw so `focus` never issues a switch-client/select-window against a pane it
* couldn't actually resolve.
*/
function parsePaneLocation$1(out, id) {
	const line = (out ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	const [, sessionName, windowId] = line.split(" ");
	return {
		sessionName,
		windowId
	};
}
/**
* The tmux window user option `MuxOpenOptions.workspaceGroup` is stored in. A user option (the
* `@` prefix) is tmux's own mechanism for a value it stores but never interprets, so tmux carries
* the tag without cyber-mux teaching it anything: it survives a window rename, and `list-windows`
* both reads it back (`#{@cm_ws}`) and filters on it server-side (`-f '#{==:#{@cm_ws},<id>}'`).
*
* Named here rather than spelled at each use so the write side and every read side cannot drift.
* Server-lifetime, like every window: it dies with the tmux server, along with the windows it tags.
*/
const TMUX_WORKSPACE_GROUP_OPTION = "@cm_ws";
/**
* The tmux window user option a grouped window's OWN name is stored in — the name the caller gave the
* tab, beside the group id, because tmux's single `window_name` field no longer holds it.
*
* tmux has ONE name field per space. A caller that composes a display name out of a tab's name
* (`pool - editor`) has destroyed `editor`, and there is no sound way back: splitting on the separator
* is ambiguous (`acme - beta - main` reads two legal ways), and reading the display name verbatim
* re-prefixes it on every round trip (`pool - pool - editor`). So the original is stored here and read
* back from here — the same rule the group id follows, one tier down. The display name is a human's to
* read; this is what a machine reads.
*
* A user option (the `@` prefix) for `TMUX_WORKSPACE_GROUP_OPTION`'s reasons exactly: tmux stores it
* without interpreting it, it survives a window rename, and `list-windows` reads it back
* (`#{@cm_tab}`). Named here rather than spelled at each use so the write side and every read side
* cannot drift.
*/
const TMUX_TAB_NAME_OPTION = "@cm_tab";
/**
* `-u`, led on EVERY tmux invocation this adapter makes.
*
* tmux(1): "-u  Write UTF-8 output to the terminal even if the first environment variable of LC_ALL,
* LC_CTYPE, or LANG that is set does not contain \"UTF-8\" or \"UTF8\"." Without it — and a substring
* test on those three variables is the whole of tmux's decision — the command client is not UTF-8, and
* tmux SANITIZES what it prints: every byte outside printable ASCII becomes a literal `_`.
*
* That is not a cosmetic loss, it is this adapter's parser. The listing formats separate their fields
* with a TAB, and a tab is 0x09. Measured on 3.7c, one binary, one isolated `-L` socket, only the
* environment differing:
*
*     env -i PATH=… HOME=… tmux -L p list-panes -a -F '#{pane_id}<TAB>#{window_id}' | cat -A  ->  %0_@0
*     env -i PATH=… HOME=… LANG=C.UTF-8 tmux …                                      | cat -A  ->  %0^I@0
*     env -i PATH=… HOME=… tmux -u -L p list-panes …                                | cat -A  ->  %0^I@0
*
* So a caller with no locale — a systemd unit, a cron job, a container entrypoint, a non-interactive
* ssh session — got N panes collapsed into ONE record whose id was the whole line. Not a throw and not
* an empty result: a plausible wrong answer, which anything culling or reconciling on the listing then
* acted on (#177).
*
* Uniform rather than scoped to the `-F` calls, for two reasons. The mangling is a whole CLASS, not
* one separator: measured, EVERY byte below 0x20, plus 0x7f, plus every non-ASCII byte, comes back as
* `_` — so `#{pane_title}` and `#{pane_current_path}` lose their non-ASCII content too, and a fix that
* only re-picked the separator would leave that half of the bug standing. And a flag that is on some
* invocations and not others is a flag someone eventually forgets; one choke point cannot be bypassed
* by adding a call site.
*
* Chosen over pinning a locale on the child environment, which was the other candidate. `LC_ALL=C`
* does NOT fix it (measured: still `_` — tmux wants the string "UTF-8", not any valid locale), so a
* pin has to name a UTF-8 locale that the host actually has, and `C.UTF-8` is a glibc spelling that
* macOS does not ship. It would also mean widening `Exec` to carry an environment, which it does not
* do today. `-u` is tmux's own answer to exactly this question and needs neither.
*
* rmux was measured too and is NOT affected — it emits a real tab under `env -i` — so `mux.rmux.ts` is
* deliberately left alone. See the `177-locale-safe-tmux-output` ADR.
*/
function runTmux(exec, args) {
	return exec("tmux", ["-u", ...args]);
}
/** tmux backend — detected via `$TMUX`. */
const tmuxMuxAdapter = withJumpHistory({
	name: "tmux",
	canSizeSplits: true,
	/**
	* `new-pane` opens a floating pane — tmux 3.7's own new command ("Add floating panes. These are
	* panes which sit above the layout ('tiled panes') like popups but unlike popups are not modal and
	* behave like panes", CHANGES 3.6b → 3.7), bound to `*` by default.
	*
	* Declared UNCONDITIONALLY rather than probed off `tmux -V`, and that is deliberate: this adapter
	* takes no version reading anywhere (its `-l`, `-e` and `@`-option paths are all declared the same
	* way), and a version probe would cost an exec on every resolution to pre-empt a failure tmux
	* already reports precisely. On tmux ≤ 3.6 the command does not exist and `new-pane` fails with
	* tmux's own `unknown command` — surfaced by the `withReason` throw in `open`, which names the
	* command that failed. A silent wrong-pane is the failure mode worth engineering against, and this
	* has none: there is nothing for an absent `new-pane` to be mistaken for.
	*
	* Both sides of this placement are now pinned against a real 3.7c binary — the read side by
	* `#{pane_floating_flag}`, the create side by the `new-pane` rows in `mux.tmux.integration.test.ts`.
	* The branch below was originally written off tmux's CHANGES file, because the tmux installed when
	* it landed was 3.6b and had no `new-pane` to run it against.
	*/
	canFloatPanes: true,
	/**
	* `true` — `resize-pane -Z`, and it is one of the oldest things tmux does. Verified live on 3.7c:
	* `list-commands` reports `resize-pane (resizep) [-DLMRTUZ] …`, and driving `-Z` against a
	* three-pane window flipped `#{window_zoomed_flag}` and grew `#{pane_width}` from 40 to 80.
	*
	* Declared even though the verb is a TOGGLE and the seam's is absolute: what this flag answers is
	* whether the backend can be made to honor `setPaneZoom` at all, and tmux can, because it also
	* reports the state the toggle has to be guarded by (`isPaneZoomed`). A backend with the toggle and
	* no read would have to omit this — that is otty's position, not tmux's.
	*/
	canZoomPanes: true,
	/**
	* `true` for both, against two commands tmux has had for as long as it has had windows. Verified
	* live on 3.7c in a throwaway server: `move-pane -d -h -s %2 -t %1` carried %2 out of window @0
	* and left it at `l=101` in @1 — to the RIGHT of %1, which is what makes `-h` the `'right'` side —
	* and `break-pane -d -s %1 -P -F` answered `@2 %1` with %1 gone from @0.
	*
	* Neither verb has the ACTIVE-pane trap `setPaneZoom` had to work around: `-s` is honored as
	* given. Measured, not assumed — with %0 active, `move-pane -s %1` moved %1 and left %0 where it
	* was, and `break-pane -s %1` broke out %1 rather than the active pane.
	*/
	canMovePanes: true,
	canBreakPanes: true,
	/**
	* Every route passes `-d`, so no open moves the attached client. tmux is the backend where this
	* cost the most to make true: `-d` was already on `new-window`, but `split-window` and `new-pane`
	* were issuing it nowhere, and both ACTIVATE what they create. Measured on 3.7c rather than read
	* off the man page — a bare `split-window` in a session focused on %0 left %1 active, and a bare
	* `new-pane` did the same for the float; with `-d` each left focus on %0 and still printed the new
	* id through `-P -F`. So the flag costs the id report nothing, which is what makes it free to add.
	*
	* There is no focus move to undo on top of that, unlike zellij: `-t` targets the pane to split
	* directly, so tmux never has to VISIT a pane to choose it.
	*/
	focusOnOpen: "preserved",
	open(exec, opts) {
		const at = opts.at ?? "tab";
		const window = at === "workspace" || at === "tab";
		const env = opts.env ? Object.entries(opts.env).flatMap(([k, v]) => ["-e", `${k}=${v}`]) : [];
		const group = window && opts.workspaceGroup != null;
		const format = "#{pane_id}	#{window_id}";
		let args;
		if (at === "pane:float") args = [
			"new-pane",
			"-d",
			...opts.from ? ["-t", opts.from.id] : [],
			...env,
			"-c",
			opts.cwd,
			"-P",
			"-F",
			format
		];
		else if (window) args = [
			"new-window",
			"-d",
			...env,
			"-c",
			opts.cwd,
			"-P",
			"-F",
			format
		];
		else {
			const from = opts.from ? ["-t", opts.from.id] : [];
			const size = opts.ratio != null ? ["-l", toTmuxSize(opts.ratio)] : [];
			args = [
				"split-window",
				"-d",
				at === "pane:down" ? "-v" : "-h",
				...from,
				...size,
				...env,
				"-c",
				opts.cwd,
				"-P",
				"-F",
				format
			];
		}
		if (window && opts.label) args.splice(1, 0, "-n", opts.label);
		const out = runTmux(exec, args);
		if (!out) throw new Error(withReason(exec, `tmux ${args[0]} failed`));
		const [pane, windowId] = splitOpenReport(out, args[0]);
		const target = {
			id: pane,
			tab: windowId
		};
		if (group && windowId) tmuxMuxAdapter.group(exec, { id: windowId }, opts.workspaceGroup);
		if (!window && opts.label) tmuxMuxAdapter.rename(exec, target, "pane", opts.label);
		if (opts.launch) tmuxMuxAdapter.submit(exec, target, opts.launch);
		return target;
	},
	rename(exec, target, tier, name) {
		if (tier === "tab") {
			runTmux(exec, [
				"rename-window",
				"-t",
				target.id,
				name
			]);
			return;
		}
		runTmux(exec, [
			"select-pane",
			"-t",
			target.id,
			"-T",
			name
		]);
	},
	group(exec, target, group, name) {
		runTmux(exec, [
			"set-option",
			"-w",
			"-t",
			target.id,
			TMUX_WORKSPACE_GROUP_OPTION,
			group
		]);
		if (name !== void 0) runTmux(exec, [
			"set-option",
			"-w",
			"-t",
			target.id,
			TMUX_TAB_NAME_OPTION,
			name
		]);
	},
	sendText(exec, target, text) {
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			"-l",
			text
		]);
	},
	sendKeys(exec, target, keys) {
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			...keys.map(toTmuxKey)
		]);
	},
	submit(exec, target, text) {
		if (!text) {
			runTmux(exec, [
				"send-keys",
				"-t",
				target.id,
				"Enter"
			]);
			return;
		}
		tmuxMuxAdapter.sendText(exec, target, text);
		runTmux(exec, [
			"send-keys",
			"-t",
			target.id,
			"Enter"
		]);
	},
	read(exec, target, opts) {
		const text = capturePane(exec, target, opts?.lines);
		if (!opts?.truncation) return { text };
		if (opts.lines === "all") return {
			text,
			truncated: false
		};
		return {
			text,
			truncated: isReadTruncated(text, capturePane(exec, target, (opts.lines ?? 0) + 1))
		};
	},
	waitForOutput(exec, target, opts) {
		return pollForOutput(tmuxMuxAdapter, exec, target, opts);
	},
	focus(exec, target) {
		const { sessionName, windowId } = parsePaneLocation(runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{session_name} #{window_id}"
		]), target.id);
		runTmux(exec, [
			"switch-client",
			"-t",
			sessionName
		]);
		runTmux(exec, [
			"select-window",
			"-t",
			windowId
		]);
		runTmux(exec, [
			"select-pane",
			"-t",
			target.id
		]);
	},
	teardown(exec, target) {
		runTmux(exec, [
			"kill-pane",
			"-t",
			target.id
		]);
	},
	paneExists(exec, target) {
		if (runTmux(exec, [
			"has-session",
			"-t",
			target.id
		]) !== null) return true;
		return (runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}"
		]) ?? "").split("\n").includes(target.id);
	},
	isPaneFocused(exec, target) {
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{pane_active} #{window_active} #{session_attached}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, paneActive, windowActive, sessionAttached] = line.split(" ");
		if (paneActive === void 0 || windowActive === void 0 || sessionAttached === void 0) return void 0;
		return paneActive === "1" && windowActive === "1" && sessionAttached !== "0";
	},
	/**
	* `resize-pane -Z`, which is a TOGGLE — the seam's member is absolute, so the state is read first
	* and the toggle issued only when it differs (`isPaneZoomed` below). All of it verified live on
	* tmux 3.7c.
	*
	* **`select-pane` before `-Z`, and it is not redundant.** `resize-pane -Z -t <pane>` on a window
	* that is ALREADY zoomed on a DIFFERENT pane does not transfer the zoom — it just unzooms, leaving
	* the other pane active and nothing zoomed (measured: with %1 zoomed, `-Z -t %2` left `z=0` on
	* every pane and %1 still active). Naming the pane is not enough on tmux; the zoom follows the
	* ACTIVE pane. `select-pane -t <pane>` fixes both halves at once — it unzooms the window as a side
	* effect of moving the active pane, and it makes the target the pane `-Z` will zoom.
	*
	* That `select-pane` is also why zooming MOVES FOCUS here, which `MuxAdapter.setPaneZoom`
	* declares rather than compensates. It is not a cost this adapter chose: a bare `-Z -t <pane>` on
	* an unfocused pane already makes that pane active on tmux, so there is no focus-preserving
	* spelling to prefer.
	*
	* Unzooming needs no `select-pane`: the guard has already established that THIS pane is the zoomed
	* one, so it is already the active pane and a bare `-Z` restores it in place, moving nothing.
	*/
	setPaneZoom(exec, target, zoomed) {
		if (tmuxMuxAdapter.isPaneZoomed(exec, target) === zoomed) return;
		if (zoomed && runTmux(exec, [
			"select-pane",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `tmux could not select pane ${target.id}`));
		if (runTmux(exec, [
			"resize-pane",
			"-Z",
			"-t",
			target.id
		]) === null) throw new Error(withReason(exec, `tmux could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`));
	},
	/**
	* `#{window_zoomed_flag}` AND `#{pane_active}`, because tmux's flag is per WINDOW: it reads `1` on
	* every pane of a zoomed window, including the small ones behind the zoomed one (verified live on
	* 3.7c — with %1 zoomed, all three panes reported `z=1`). The pane that is actually big is the
	* window's ACTIVE pane, so the per-pane answer the seam promises is the conjunction.
	*
	* Read out of `list-panes -a`, the same server-wide listing `isPaneFocused` uses, rather than
	* `display-message -p -t <pane>`: display-message answers a pane that no longer exists with a blank
	* line and exit code 0 (measured on 3.7c), which is indistinguishable from a real answer whose
	* fields did not expand. A missing LINE is unambiguous, and `undefined` is then the honest report
	* rather than a false `false`.
	*
	* `#{session_attached}` is deliberately NOT part of this, unlike `isPaneFocused`'s answer: a pane
	* is zoomed in its window whether or not any client is looking, and a detached session's zoom is
	* still there when a client attaches.
	*/
	isPaneZoomed(exec, target) {
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id} #{window_zoomed_flag} #{pane_active}"
		]);
		if (!out) return void 0;
		const line = out.split("\n").find((l) => l.split(" ")[0] === target.id);
		if (!line) return void 0;
		const [, zoomedFlag, paneActive] = line.split(" ");
		return zoomedFlag === "1" && paneActive === "1";
	},
	/**
	* `move-pane -s <src> -t <dst>`, with `-h`/`-v` choosing the side. Measured on 3.7c: `-h` lands the
	* moved pane to the RIGHT of the destination (`l=101` beside a destination at `l=0 w=100`) and
	* `-v` lands it BELOW, which is the mapping this member's `'right'`/`'down'` takes.
	*
	* `-d` is not decoration: without it tmux SELECTS the destination window and makes the moved pane
	* active, dragging an attached client to a window the caller never asked to look at (measured —
	* a bare `move-pane` left the client on @1 with %1 active there). With it the client stays put and
	* the destination's own active pane is untouched.
	*
	* The re-read afterwards is what turns tmux's `void` command into the seam's `OpenedPane`.
	* `move-pane` has no `-P`/`-F` at all — unlike `break-pane` below — so the window the pane landed
	* in has to be asked for, and asking doubles as the confirmation that the pane survived the move.
	* No `workspace`: tmux has no such tier, and `open` reports none either.
	*/
	movePane(exec, target, destination, side) {
		if (runTmux(exec, [
			"move-pane",
			"-d",
			side === "down" ? "-v" : "-h",
			"-s",
			target.id,
			"-t",
			destination.id
		]) === null) throw new Error(withReason(exec, `tmux could not move pane ${target.id} to ${destination.id}`));
		return tmuxPaneLocation(exec, target.id, "move");
	},
	/**
	* `break-pane -s <src> -P -F`, which reports the pane and its NEW window in the same call — so
	* unlike `movePane` this needs no second read. Driven on 3.7c: with %0 active, `break-pane -d -s
	* %1` answered `@2 %1` and left %0 alone in @0.
	*
	* `at` is ignored, and that is the tier collapse `open` already makes rather than a member
	* ignoring its argument: tmux has no workspace tier, so `'tab'` and `'workspace'` are both a new
	* Window here, exactly as `MuxPlacement`'s two space placements both are. The returned
	* `OpenedPane` carries no `workspace`, which is how a caller sees the collapse rather than being
	* told a false one.
	*
	* `-d` for `movePane`'s reason. Breaking out a pane that is already alone in its window is a
	* no-op that reports its existing window (measured on 3.7c) — the seam declares that rather than
	* spending a read to normalize it.
	*/
	breakPane(exec, target, _at) {
		const out = runTmux(exec, [
			"break-pane",
			"-d",
			"-s",
			target.id,
			"-P",
			"-F",
			"#{pane_id} #{window_id}"
		]);
		if (!out) throw new Error(withReason(exec, `tmux could not break out pane ${target.id}`));
		const [pane, window] = out.trim().split(" ");
		if (!pane || !window) throw new Error(`tmux break-pane did not report the pane and window of ${target.id}`);
		return {
			id: pane,
			tab: window
		};
	},
	/**
	* Tab-separated, not space — the same rule `describeTmuxRegion` follows, and for the same reason:
	* `pane_current_path` and `pane_title` can both contain spaces. The old space-separated format
	* recovered the cwd by rejoining everything after the command, which works only while the cwd is
	* the LAST field. A label is a human's and may hold anything, so appending one to that format would
	* make both fields unrecoverable — `my worker` and `/repo/my dir` cannot be told apart by a space.
	* A tab can appear in neither id nor command, and the two free-text fields are separated by one.
	*/
	listPanes(exec) {
		const out = runTmux(exec, [
			"list-panes",
			"-a",
			"-F",
			"#{pane_id}	#{pane_current_command}	#{pane_current_path}	#{pane_title}	#{host}	#{pane_floating_flag}"
		]);
		if (!out) return [];
		return out.split("\n").filter(Boolean).map((line) => {
			const [id, , cwd, title, host, floating] = line.split("	");
			const pane = {
				id: id ?? "",
				mux: "tmux",
				floating: floating === "1"
			};
			if (cwd) pane.cwd = cwd;
			const label = paneLabel(title, host);
			if (label) pane.label = label;
			return pane;
		}).filter((p) => p.id !== "");
	},
	regions: {
		describeRegion(exec, target) {
			return describeTmuxRegion(exec, target.id);
		},
		/**
		* `resize-pane -x/-y` in CELLS, never `-x <percent>`, and the difference is not cosmetic: tmux
		* takes a percentage of the WINDOW, while the seam's `ratio` is a fraction of the pane's own
		* SPLIT REGION. Those are the same number only in a two-pane window, so a nested layout would be
		* sized against the wrong denominator — silently, and only for the users with more than one
		* split. Cells computed from the rects tmux just reported are exact at every depth.
		*
		* Verified against a live tmux 3.7c (`mux.tmux.integration.test.ts`): `-x` sizes the target pane
		* and its sibling absorbs the difference, `-y` does the same on a stacked split, and a resize
		* inside a nested region leaves the outer divider where it was.
		*/
		resizePane(exec, target, ratio) {
			const split = enclosingSplit(describeTmuxRegion(exec, target.id), target.id);
			if (!split) throw new Error(`tmux pane ${target.id} is the only pane in its region — there is no split to resize`);
			const flag = split.direction === "right" ? "-x" : "-y";
			const cells = toTmuxResizeCells(split, ratio);
			if (runTmux(exec, [
				"resize-pane",
				"-t",
				target.id,
				flag,
				String(cells)
			]) === null) throw new Error(withReason(exec, `tmux could not resize pane ${target.id}`));
		},
		/**
		* tmux has NO workspace tier — `workspace` and `tab` both collapse onto a Window — so a workspace
		* is not a fact this backend holds. What it holds is the grouping TAG the walk wrote
		* (`MuxOpenOptions.workspaceGroup`, stored in a window user option), so the read here is
		* literally *"which windows carry this group id"*.
		*
		* The tag, never the label. `list-windows -a` spans SESSIONS, so a bare name match would
		* over-collect a same-named window from another session, and taking the workspace off a
		* `<workspace> - <tab>` label is unsound in the first place (`acme - beta - main` splits two ways,
		* both legal). `-f '#{==:#{@cm_ws},<id>}'` keys on what actually identifies the group, filtered
		* server-side — the tag survives a window rename, which a name-encoded grouping does not.
		*
		* A window with NO tag is a workspace of ONE: the honest answer for a window nobody grouped, and
		* it costs no further call — the caller's own window is the whole workspace.
		*/
		describeWorkspace(exec, target) {
			const out = runTmux(exec, [
				"display-message",
				"-p",
				"-t",
				target.id,
				`#{window_id}\t#{${TMUX_WORKSPACE_GROUP_OPTION}}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`
			]);
			if (!out) throw new Error(withReason(exec, `tmux could not resolve the workspace around pane ${target.id}`));
			const [windowId, group, ownName, ...nameParts] = out.split("\n")[0].split("	");
			if (!windowId) throw new Error(`tmux did not report the window around pane ${target.id}`);
			if (!group) return [tmuxTab(exec, windowId, ownName, nameParts.join("	"))];
			const listed = runTmux(exec, [
				"list-windows",
				"-a",
				"-F",
				`#{window_id}\t#{${TMUX_TAB_NAME_OPTION}}\t#{window_name}`,
				"-f",
				`#{==:#{${TMUX_WORKSPACE_GROUP_OPTION}},${group}}`
			]);
			if (!listed) throw new Error(withReason(exec, `tmux could not enumerate the windows grouped as ${group}`));
			const tabs = listed.split("\n").filter(Boolean).map((line) => line.split("	")).filter(([id]) => Boolean(id)).map(([id, own, ...rest]) => tmuxTab(exec, id, own, rest.join("	")));
			if (tabs.length === 0) throw new Error(`tmux reported no windows grouped as ${group}`);
			return tabs;
		}
	}
});
/**
* One window, read as a tab: its id, the tab's OWN name, and its region's geometry.
*
* `ownName` is what `group` stored (`TMUX_TAB_NAME_OPTION`) and it WINS, because `windowName` is the
* display name — on a grouped window that is the composed `pool - editor`, whose `editor` tmux's
* single name field no longer holds. Reporting the display name instead would compound the prefix on
* every capture/apply round trip (`pool - pool - editor`), and splitting it back apart is the unsound
* parse the option exists to refuse.
*
* The window name is the FALLBACK, not a second guess: a window carrying no stored name is one nobody
* composed a display name for, so its name already IS its own name. That covers the untagged window —
* a workspace of one — and any window a caller grouped without naming.
*/
function tmuxTab(exec, windowId, ownName, windowName) {
	const tab = {
		id: windowId,
		panes: describeTmuxRegion(exec, windowId)
	};
	const label = ownName || windowName;
	if (label) tab.label = label;
	return tab;
}
/**
* Every pane of the region `id` names, with its rectangle. `id` is a pane id (that pane's own window)
* or a window id (that window) — `list-panes -t` resolves both, which is what lets the region read and
* the workspace read share one query instead of two that could drift apart.
*
* `-t` scopes `list-panes` to ONE window — the region tier, which is what capture captures. Without
* `-a`, so this never reaches the panes of some other window.
*
* `#{pane_left}`/`#{pane_top}` are window-relative, and the widths exclude the divider column tmux
* draws between panes (a 200-wide window split side by side reports 119 + 80, not 200) — both are
* exactly what `RegionPane.rect` documents, so nothing is adjusted here.
*
* Tab-separated, not space: `pane_current_path` and `pane_title` can both contain spaces, and
* splitting a path on spaces is how a directory with one in it silently becomes the wrong pane.
*/
function describeTmuxRegion(exec, id) {
	const out = runTmux(exec, [
		"list-panes",
		"-t",
		id,
		"-F",
		"#{pane_id}	#{pane_left}	#{pane_top}	#{pane_width}	#{pane_height}	#{pane_current_path}	#{pane_title}	#{host}"
	]);
	if (!out) throw new Error(withReason(exec, `tmux could not describe the region around pane ${id}`));
	const panes = [];
	for (const line of out.split("\n").filter(Boolean)) {
		const [paneId, left, top, width, height, cwd, title, host] = line.split("	");
		if (!paneId) continue;
		const pane = {
			id: paneId,
			rect: {
				x: Number(left),
				y: Number(top),
				width: Number(width),
				height: Number(height)
			}
		};
		if (cwd) pane.cwd = cwd;
		const label = paneLabel(title, host);
		if (label) pane.label = label;
		panes.push(pane);
	}
	if (panes.length === 0) throw new Error(`tmux reported no panes in the region around pane ${id}`);
	return panes;
}
/**
* A tmux pane's label — its title, unless that title is the hostname tmux handed it.
*
* **tmux has no "unset title"**: it defaults `pane_title` to the hostname, so a pane nobody ever named
* reports a name nobody chose, and every pane in an untouched session reports the SAME one. Exporting
* that would label them all `zeta`, and `zeta` would then resolve to every pane in the session —
* ambiguity manufactured out of nothing. A title that differs from the host is one someone set
* (cyber-mux's own `select-pane -T` among them), so it is the author's and survives.
*
* One home for the rule, called by BOTH reads — `listPanes` (which a name resolves against) and
* `describeTmuxRegion` (which a capture exports). Two spellings of a heuristic this load-bearing is
* how the listing and the capture come to disagree about which panes are named.
*
* The comparison is the workaround, not the shape of the thing: herdr has the honest primitive and
* omits the key outright until a pane is renamed, so it needs no rule at all.
*/
function paneLabel(title, host) {
	return title && title !== host ? title : void 0;
}
/**
* The `-P -F '#{pane_id}\t#{window_id}'` report EVERY open asks for, split back into its two ids.
* Tab-separated because neither id can contain a tab.
*
* A report that does not carry both throws rather than returning half an answer: the window is the
* pane's tab, which `OpenedPane.tab` promises is always present, and it is also what a grouping open
* tags. Guessing either would be worse than failing — a caller would name or group nothing and never
* learn it.
*/
function splitOpenReport(out, command) {
	const [pane, windowId] = out.split("	");
	if (!pane || !windowId) throw new Error(`tmux ${command} did not report the new pane's id and window id`);
	return [pane, windowId];
}
/**
* Where a pane lives NOW, as the `OpenedPane` a relocation has to answer with — the read `move-pane`
* cannot give, because it has no `-P`/`-F` to report through.
*
* Server-wide `list-panes -a` rather than `display-message -p -t <pane>`, for `isPaneZoomed`'s
* reason: display-message answers a pane that no longer exists with a blank line and exit code 0, so
* a move that silently lost its pane would read as a successful one. A missing LINE is unambiguous,
* and here it means the relocation did not land — which throws rather than reporting a false success.
*
* No `workspace` on the result: tmux has no such tier, so a relocation reports none exactly as an
* `open` does.
*/
function tmuxPaneLocation(exec, id, verb) {
	const line = (runTmux(exec, [
		"list-panes",
		"-a",
		"-F",
		"#{pane_id} #{window_id}"
	]) ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`tmux could not resolve pane ${id} after the ${verb}`);
	const [, windowId] = line.split(" ");
	if (!windowId) throw new Error(`tmux did not report a window for pane ${id} after the ${verb}`);
	return {
		id,
		tab: windowId
	};
}
/**
* The seam's `ratio` as the CELL count `resize-pane -x/-y` wants for the target pane.
*
* Computed through the SECOND side rather than the target directly, because that is the definition
* `ratioOf` (`region-tree.ts`) reads a live split back with, and a write that used the other formula
* would not round-trip: tmux eats a column for the divider, so `first / (first + second)` and
* `1 - second / total` disagree by exactly that column. Going through the second side means a region
* described at 0.6 and resized to 0.6 is a no-op, which is the property a caller restoring a drifted
* layout depends on.
*
* The divider is MEASURED (`extent - targetExtent - otherExtent`) rather than assumed to be one
* column: it is the same arithmetic on a backend that draws no divider, so nothing here is tmux-shaped
* beyond the flag it renders into.
*/
function toTmuxResizeCells(split, ratio) {
	assertRatioInRange(ratio);
	const second = Math.round((split.targetIsFirst ? 1 - ratio : ratio) * split.extent);
	if (!split.targetIsFirst) return second;
	const divider = split.extent - split.targetExtent - split.otherExtent;
	return split.extent - divider - second;
}
/**
* `ratio` is the fraction kept by the ORIGINAL pane; tmux's `-l` sizes the NEW one. So this INVERTS
* — `1 - ratio` — where herdr's `--ratio` passes the same number through untouched. The two backends
* genuinely convert in opposite directions, and applying the inversion to both (or to neither) is
* the way this gets silently backwards: a 0.333 template would size the original pane at 67%.
*
* Percent rather than cells: tmux takes `-l` as either, and a percentage is the only form that means
* the same thing without first querying the region's size.
*/
function toTmuxSize(ratio) {
	assertRatioInRange(ratio);
	return `${Math.round((1 - ratio) * 100)}%`;
}
/**
* The core vocabulary's tmux spelling. Exactly one member differs — probed, not read off tmux(1):
* tmux has no `Backspace` key name, so it would *type* the word (its unrecognized-token fallback);
* its name for that key is `BSpace` (tmux(1): "the following special key names are accepted: Up,
* Down, Left, Right, BSpace, BTab, DC ..."). Every other core key — `Up` `Down` `Left` `Right`
* `Enter` `Escape` `Tab` `Space` `C-c` `F1`-`F12` — is already tmux's own name for it.
*
* Deliberately a rename table, NOT a validation table: a token outside the core is forwarded
* verbatim (the contract), so this must not reject what it does not recognize. Keeping a full tmux
* key list here would make the passthrough a second vocabulary to maintain.
*/
const TMUX_KEY_RENAMES = { Backspace: "BSpace" };
/**
* One spelling of the capture, taken by `read` for the snapshot AND for the one-row-deeper truncation
* probe — so the two differ in exactly the number they disagree about and nothing else. `lines`
* omitted is tmux's own default window: the visible screen, with no `-S` at all.
*/
function capturePane(exec, target, lines) {
	const args = [
		"capture-pane",
		"-p",
		"-t",
		target.id
	];
	if (lines === "all") args.push("-S", "-");
	else if (lines != null) args.push("-S", `-${lines}`);
	return runTmux(exec, args) ?? "";
}
function toTmuxKey(key) {
	return TMUX_KEY_RENAMES[key] ?? key;
}
/**
* `tmux list-panes -a -F '#{pane_id} #{session_name} #{window_id}'` lists every pane server-wide.
* Resolving fails — no line's pane id matches `id` — when the pane no longer exists in the backend,
* and that must throw so `focus` never issues a switch-client/select-window against a pane it
* couldn't actually resolve.
*/
function parsePaneLocation(out, id) {
	const line = (out ?? "").split("\n").find((l) => l.split(" ")[0] === id);
	if (!line) throw new Error(`peer's pane ${id} could not be resolved to beam to`);
	const [, sessionName, windowId] = line.split(" ");
	return {
		sessionName,
		windowId
	};
}
/** The real id source — a v4 UUID. The shell binds this; core takes `NewId` as a parameter. */
const nodeNewId = () => randomUUID();
/**
* WezTerm backend — detected via `$WEZTERM_PANE`. Drives WezTerm's built-in multiplexer through
* `wezterm cli …` (https://wezterm.org/cli/general.html), the same synchronous-CLI shape tmux and
* herdr already give `Exec`.
*
* Probed from `wezterm cli --help`/the CLI reference docs only — there is no live WezTerm GUI in
* this sandbox, so nothing here carries the "verified against a live binary" claim `session.tmux.ts`
* and `session.herdr.ts` make. Several real capability gaps fell out of that probe, not just missing
* polish:
*
* - **No `--env` on `spawn`/`split-pane` at all.** Unlike herdr (native everywhere except one
*   worktree route), WezTerm's CLI has no env flag on ANY space-creating command — every route is
*   the exception, so `open`'s env always rides the `envFallback` compensation (a `env K=V` prefix
*   on the launch command, or a stderr warning with none to ride), never a native flag.
* - **No way to title a PANE**, at birth or after — `set-tab-title`/`set-window-title` exist, there
*   is no pane equivalent. `rename(..., 'pane', …)` throws; `open`'s pane-tier `label` degrades to a
*   stderr warning rather than silently dropping it or failing the whole open.
* - **A real focus-query primitive, and this file used to deny it.** `cli list-clients --format
*   json` carries `focused_pane_id` per attached client, and it MOVES: measured on the pinned
*   20240203 build with a GUI client attached to a headless mux server, it followed `cli
*   activate-pane` in both directions. `isPaneFocused` reads it and no longer answers a blanket
*   `undefined`. What it deliberately does NOT read is `list --format json`'s `is_active`, which is
*   the seam-shaped trap here: that flag is per-TAB, and the same run measured THREE rows reporting
*   `is_active: true` at once across two tabs and two windows.
* - **A real, natively ABSOLUTE pane zoom, and it is the one thing in this file that WAS driven.**
*   `cli zoom-pane --pane-id <id> --zoom|--unzoom|--toggle`, plus an `is_zoomed` flag on every
*   `cli list --format json` row. Both were exercised against a headless `wezterm-mux-server` on the
*   pinned 20240203 build, so `canZoomPanes`, `setPaneZoom` and `isPaneZoomed` below carry the live
*   claim the rest of this header does not. Issue #142 filed this backend as "needs confirming — no
*   documented zoom verb"; it has one, and a better-shaped one than any other backend here.
* - **No per-key press primitive** — there is no `send-keys`-shaped verb, only `send-text`. The core
*   vocabulary is instead realized by encoding each key as its raw terminal byte sequence and typing
*   it via `send-text --no-paste`; see `WEZTERM_KEY_BYTES`.
* - **No pane geometry** — `list --format json` reports a pane's `size` (rows/cols) but no position,
*   so there is nothing to build a `PaneRect` from. `describeRegion`/`describeWorkspace` are omitted
*   entirely, the same optional-omission `template save` already handles for a backend that cannot.
* - **No git-worktree concept in the CLI at all** — no `worktree` subcommand, so like tmux this
*   backend never binds one to a workspace; `worktree` is omitted.
*
* `spawn`/`split-pane` report only the new pane's bare id — unlike tmux/herdr, which embed the tab
* (and workspace) in the same `-F`/JSON envelope the pane id rides out on. So `OpenedPane.tab` costs
* a follow-up `wezterm cli list --format json` lookup here, not a free read of output already held.
*/
/**
* Build the WezTerm adapter over its injected effects. The only effect it takes is `newId` — the id
* source for the fresh workspace name minted when the caller opens a `workspace` without a `label`.
* Exported as a factory (with `weztermMuxAdapter` binding the real one below) so a test can inject a
* deterministic id instead of a UUID, exactly the seam `Exec`/`TemplateStore` already are.
*/
function createWeztermAdapter(deps) {
	const adapter = {
		name: "wezterm",
		canSizeSplits: true,
		/**
		* `'restored'`. WezTerm's CLI has no suppress-focus flag on any creating verb — `cli spawn
		* --help` and `cli split-pane --help` on the pinned 20240203 build list `--pane-id`, the
		* direction/placement flags, `--cells`/`--percent`, `--cwd`, `--move-pane-id`, `--domain-name`,
		* `--window-id`, `--new-window` and `--workspace`, and nothing resembling `--no-focus`. Measured,
		* not read: a split of pane 0 left pane 1 as its tab's active pane, and a `spawn` made its new
		* tab's pane active too.
		*
		* So the focus move cannot be SUPPRESSED here, which is why the old boolean answered `false` and
		* stopped. It can be UNDONE, and that is what changed: `cli list-clients` reports
		* `focused_pane_id` (see `isPaneFocused` for the live proof that it tracks focus), so the pane
		* the caller was on is readable before the open and `cli activate-pane` puts them back after.
		* The old comment argued a restore would be "a second visible focus move… worse than the honest
		* `false`", and that argument does not survive the seam having a value for it: `'restored'`
		* SAYS there is a visible detour, and a caller told the truth about a flicker is better served
		* than one told nothing and left stranded.
		*
		* The restore is a no-op when nothing moved — `restoringFocus` re-activates the pane the client
		* was already on — which also makes it safe under a reading this box cannot settle. Measured
		* with a real GUI client attached, `focused_pane_id` did NOT follow a `split-pane` even though
		* `is_active` did, so wezterm may already leave the attached client alone. If it does, this
		* costs one redundant `activate-pane`; if it does not, it is the fix. Either way the caller ends
		* on the pane they started on, which is the only thing this declaration promises.
		*/
		focusOnOpen: "restored",
		/**
		* `true` — `wezterm cli zoom-pane --pane-id <id> --zoom|--unzoom`, and this is the ONE claim in
		* this file that IS verified against a live binary. Issue #142 filed wezterm as "needs
		* confirming — `wezterm cli` has no documented zoom verb; zoom is a GUI key action". That is
		* wrong, and the measurement is `wezterm cli --help` on 20240203-110809-5046fc22 (the version
		* `pull-request.yml` pins), which lists `zoom-pane   Zoom, unzoom, or toggle zoom state`, with
		* `zoom-pane --help` giving `--pane-id`, `--zoom`, `--unzoom` and `--toggle`.
		*
		* It is also the best-behaved zoom on this seam. Driven against a real headless
		* `wezterm-mux-server` with three panes in a tab: `--zoom` is per-PANE and truly absolute —
		* repeating it on an already-zoomed pane changed nothing, `--zoom` on a second pane while the
		* first was zoomed TRANSFERRED the zoom (which neither tmux nor zellij does), and `--unzoom` on a
		* pane that was not zoomed left its zoomed sibling alone. Every other backend here needs the
		* seam's read-first guard to get those three properties; wezterm has them natively.
		*/
		canZoomPanes: true,
		/**
		* `true` for both, against two verbs driven live on the pinned 20240203 build through a headless
		* `wezterm-mux-server`. They are two DIFFERENT commands here, which is part of why the seam keeps
		* the members apart: `split-pane --pane-id <dst> --right|--bottom --move-pane-id <src>` relocates
		* a pane beside another one, and `move-pane-to-new-tab --pane-id <src>` promotes it.
		*
		* `--move-pane-id` is the flag that makes wezterm capable at all, and it is easy to miss: the
		* move is not its own verb, it is a mode of `split-pane` ("Instead of spawning a new command,
		* move the specified pane into the newly created split"). Measured: `split-pane --pane-id 2
		* --bottom --move-pane-id 1` carried pane 1 out of window 0 into pane 2's tab with its id intact
		* and printed `1`.
		*/
		canMovePanes: true,
		canBreakPanes: true,
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "pane:float") refuseFloatingPane(adapter.name);
			if (opts.ratio != null) assertRatioInRange(opts.ratio);
			return restoringFocus({
				read: () => focusedWeztermPane(exec),
				restore: (pane) => adapter.focus(exec, { id: pane })
			}, () => {
				if (at === "workspace") {
					const workspace = opts.label ?? `cyber-mux-${deps.newId().slice(0, 8)}`;
					const out = exec("wezterm", [
						"cli",
						"spawn",
						"--new-window",
						"--workspace",
						workspace,
						"--cwd",
						opts.cwd
					]);
					if (!out) throw new Error(withReason(exec, "wezterm cli spawn --new-window failed"));
					const pane = out.trim();
					if (!pane) throw new Error("wezterm cli spawn --new-window did not report the new pane id");
					const opened = {
						id: pane,
						tab: resolveTab(exec, pane),
						workspace
					};
					runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				if (at === "tab") {
					const out = exec("wezterm", [
						"cli",
						"spawn",
						...opts.within ? ["--window-id", resolveWorkspaceWindow(exec, opts.within)] : [],
						"--cwd",
						opts.cwd
					]);
					if (!out) throw new Error(withReason(exec, "wezterm cli spawn failed"));
					const pane = out.trim();
					if (!pane) throw new Error("wezterm cli spawn did not report the new pane id");
					const opened = withTabAndWorkspace(exec, pane);
					if (opts.label) adapter.rename(exec, { id: opened.tab }, "tab", opts.label);
					runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
					return opened;
				}
				const direction = at === "pane:down" ? ["--bottom"] : ["--right"];
				const from = opts.from ? ["--pane-id", opts.from.id] : [];
				const size = opts.ratio != null ? ["--percent", toWeztermSize(opts.ratio)] : [];
				const out = exec("wezterm", [
					"cli",
					"split-pane",
					...direction,
					...from,
					...size,
					"--cwd",
					opts.cwd
				]);
				if (!out) throw new Error(withReason(exec, "wezterm cli split-pane failed"));
				const pane = out.trim();
				if (!pane) throw new Error("wezterm cli split-pane did not report the new pane id");
				const opened = withTabAndWorkspace(exec, pane);
				if (opts.label) process.stderr.write(`wezterm cannot name a pane — "${opts.label}" was not set on pane ${opened.id}\n`);
				runLaunch$1(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			});
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				exec("wezterm", [
					"cli",
					"set-tab-title",
					"--tab-id",
					target.id,
					name
				]);
				return;
			}
			throw new Error(`wezterm cannot name a pane (only a tab or window) — asked to rename ${target.id}`);
		},
		group() {},
		sendText(exec, target, text) {
			exec("wezterm", [
				"cli",
				"send-text",
				"--pane-id",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			const bytes = keys.map((k) => WEZTERM_KEY_BYTES[k] ?? k).join("");
			exec("wezterm", [
				"cli",
				"send-text",
				"--pane-id",
				target.id,
				"--no-paste",
				bytes
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			const text = getText(exec, target, opts?.lines);
			if (!opts?.truncation) return { text };
			if (opts.lines === "all") return {
				text,
				truncated: false
			};
			return {
				text,
				truncated: isReadTruncated(text, getText(exec, target, (opts.lines ?? 0) + 1))
			};
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			exec("wezterm", [
				"cli",
				"activate-pane",
				"--pane-id",
				target.id
			]);
		},
		teardown(exec, target) {
			exec("wezterm", [
				"cli",
				"kill-pane",
				"--pane-id",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listWeztermPanes(exec).some((p) => String(p.pane_id) === target.id);
		},
		/**
		* `wezterm cli list-clients --format json` carries `focused_pane_id` per attached client. This
		* member used to return a hard `undefined` on the grounds that "there is no primitive to ask",
		* and **that was wrong** — measured on the pinned 20240203-110809-5046fc22 build, against a
		* headless `wezterm-mux-server` with a real GUI client attached to it over the same socket:
		* `focused_pane_id` read `0` at rest, `1` after `cli activate-pane --pane-id 1`, and `0` again
		* after activating pane 0 back. It tracks focus, live, in both directions.
		*
		* **Not `list --format json`'s `is_active`**, which is the field this file already reads for
		* zoom and the obvious-looking answer. It is per-TAB, and the same run measured why that is
		* fatal here: with two tabs in one window and a second window open, THREE rows reported
		* `is_active: true` at once. It answers "is this the active pane of its tab", so a caller asking
		* "is the user looking at this pane" would get a confident `true` for two panes they are not
		* looking at — the plausible wrong answer, not a throw.
		*
		* Three-valued, and each value is earned:
		*
		* - `undefined` when the pane is in no listing (gone, or the listing itself failed —
		*   `listWeztermPanes` folds an exec failure into an empty array, which lands here as "cannot
		*   say" rather than as "not focused").
		* - `undefined` when NO client is attached, which a headless mux server reports as a literal
		*   `[]` (measured). Nobody is viewing anything, so there is no focused pane for this one to
		*   fail to be, and `false` would be reading a fact out of an absence.
		* - `true`/`false` otherwise, against every attached client: focused if ANY of them is on this
		*   pane. `MuxTarget` carries no client qualifier, so "the caller's client" is not expressible
		*   and any-client is the only answerable reading.
		*/
		isPaneFocused(exec, target) {
			if (!listWeztermPanes(exec).some((p) => String(p.pane_id) === target.id)) return void 0;
			const clients = listWeztermClients(exec);
			if (clients === void 0 || clients.length === 0) return void 0;
			return clients.some((c) => c.focused_pane_id != null && String(c.focused_pane_id) === target.id);
		},
		/**
		* `zoom-pane --zoom|--unzoom`, the native absolute form — no toggle to compose and no state to
		* read back first on wezterm's own account (see `canZoomPanes` for the live probe). The guard is
		* kept anyway, and it is the seam's contract rather than a wezterm need: `setPaneZoom` promises
		* that a pane already in the requested state is not touched at all, and that promise is uniform
		* across adapters or it is not a promise. It costs one `cli list` here.
		*
		* Zooming makes the pane ACTIVE (measured: `is_active` moved to the zoomed pane), which
		* `MuxAdapter.setPaneZoom` declares. Unzooming moves nothing.
		*
		* Throws on failure rather than reporting a false success: a pane id wezterm cannot resolve
		* fails the command outright (`unable to resolve current tab; terminating`, exit 1, measured),
		* which reaches this as a `null` from `Exec`.
		*/
		setPaneZoom(exec, target, zoomed) {
			if (adapter.isPaneZoomed(exec, target) === zoomed) return;
			if (exec("wezterm", [
				"cli",
				"zoom-pane",
				"--pane-id",
				target.id,
				zoomed ? "--zoom" : "--unzoom"
			]) === null) throw new Error(`wezterm could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`);
		},
		/**
		* `is_zoomed`, per pane, off the `cli list --format json` call this adapter already makes — free,
		* exactly as zellij's `is_fullscreen` is, and per-pane rather than the tab-wide flag tmux and
		* herdr report. Verified live on 20240203: the field is present on every row and flipped to
		* `true` on precisely the pane that was zoomed.
		*
		* This is the one read-back wezterm HAS, and the contrast with `isPaneFocused` right above is
		* the point rather than an inconsistency: the same JSON row that carries no answer for focus
		* carries a real one for zoom, so this member answers and that one still does not.
		*
		* Unresolvable (no matching record) answers `undefined`, never a false `false`.
		*/
		isPaneZoomed(exec, target) {
			const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === target.id);
			if (!found) return void 0;
			return found.is_zoomed === true;
		},
		/**
		* `split-pane --pane-id <dst> --right|--bottom --move-pane-id <src>` — a MODE of the split verb
		* rather than a move verb of its own, and the destination is named as `--pane-id`, the pane being
		* split. That is exactly the seam's destination, which is the strongest single argument for a
		* pane-typed destination: wezterm has no way to name a tab here at all.
		*
		* Prints the moved pane's id on success (`1`, measured) and keeps it — wezterm ids are
		* server-wide, so unlike herdr nothing is renamed by crossing a window. The `OpenedPane` still
		* costs a `cli list` lookup, for `resolveTab`'s reason: the id is all that comes back, and the
		* tab and workspace the pane landed in are exactly what changed.
		*
		* Moving MOVES FOCUS here and there is no flag to stop it — the moved pane becomes its new tab's
		* active pane (measured). That is the same thing `focusOnOpen: 'restored'` above
		* already declares about every wezterm route, reported rather than compensated.
		*/
		movePane(exec, target, destination, side) {
			if (exec("wezterm", [
				"cli",
				"split-pane",
				"--pane-id",
				destination.id,
				side === "down" ? "--bottom" : "--right",
				"--move-pane-id",
				target.id
			]) === null) throw new Error(`wezterm could not move pane ${target.id} to ${destination.id}`);
			return withTabAndWorkspace(exec, target.id);
		},
		/**
		* `move-pane-to-new-tab --pane-id <src>`, plus `--new-window --workspace <name>` for the
		* workspace tier — wezterm's workspace is a set of WINDOWS, so a pane can only reach a new one
		* by taking a new window with it.
		*
		* **The success check is `=== null`, not falsiness, and that is a real bug this avoids**: this
		* verb prints NOTHING on success (measured — empty stdout, exit 0), so an `if (!out)` guard
		* would throw on every successful break. `Exec` reports a failure as `null` and an empty
		* success as `''`; only the strict check tells them apart.
		*
		* The workspace name is MINTED when the caller reaches the workspace tier, exactly as `open`
		* does at that tier and for the same reason: `--workspace` defaults to `"default"`, so omitting
		* it would put the "new workspace" in the one the caller was already in. wezterm has one string
		* per workspace rather than an opaque id, so the minted name IS the identity.
		*
		* Costs the same `cli list` lookup `movePane` does, and here it is not optional at all: nothing
		* is printed, so the tab the pane landed in can only be read back.
		*/
		breakPane(exec, target, at) {
			const args = [
				"cli",
				"move-pane-to-new-tab",
				"--pane-id",
				target.id
			];
			if (at === "workspace") args.push("--new-window", "--workspace", `cyber-mux-${deps.newId().slice(0, 8)}`);
			if (exec("wezterm", args) === null) throw new Error(`wezterm could not break out pane ${target.id} into its own ${at}`);
			return withTabAndWorkspace(exec, target.id);
		},
		listPanes(exec) {
			return listWeztermPanes(exec).map((p) => {
				const pane = {
					id: String(p.pane_id),
					mux: "wezterm",
					floating: false
				};
				const cwd = weztermCwd(p.cwd);
				if (cwd) pane.cwd = cwd;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
createWeztermAdapter({ newId: nodeNewId });
/**
* `wezterm cli spawn`/`split-pane` report ONLY the new pane's bare id on stdout — unlike tmux/herdr,
* neither embeds the tab (or workspace) in that same output. So the tab this pane landed in is a
* follow-up `list --format json` lookup rather than a free read of an envelope already held.
* `OpenedPane.tab` is still required — every multiplexer has the Tab level — it simply costs more
* here than the "no extra call" property tmux/herdr get to claim.
*/
function resolveTab(exec, pane) {
	const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === pane);
	if (!found) throw new Error(`wezterm did not report a tab for the new pane ${pane}`);
	return String(found.tab_id);
}
/**
* A window of the named workspace — what `spawn --window-id` needs to place a tab in a workspace
* WezTerm's CLI cannot target directly (`--workspace` only names the space a `--new-window` spawn
* creates, so it cannot place a tab in an existing one).
*
* Throws rather than falling back to an untargeted spawn: an unresolvable anchor means the workspace
* is gone, and the untargeted spawn is exactly the wrong-space bug `within` was added to close.
*/
function resolveWorkspaceWindow(exec, workspace) {
	const found = listWeztermPanes(exec).find((p) => p.workspace === workspace);
	if (!found) throw new Error(`wezterm reported no window in workspace ${workspace} to open a tab in`);
	return String(found.window_id);
}
/** `resolveTab` plus the workspace the same lookup already answers — one call serves both facts. */
function withTabAndWorkspace(exec, pane) {
	const found = listWeztermPanes(exec).find((p) => String(p.pane_id) === pane);
	if (!found) throw new Error(`wezterm did not report a tab for the new pane ${pane}`);
	return {
		id: pane,
		tab: String(found.tab_id),
		workspace: found.workspace
	};
}
/**
* Env is native at NO tier on this backend — `spawn`/`split-pane` take no `--env` at all, unlike
* herdr (native everywhere but one worktree route). So every `open` funnels through the same
* fallback herdr's worktree route uses: with a launch command, env rides in as an `env K=V` prefix;
* with none, a warning names what did not land. `envFallback` is a no-op when there is no env to
* carry, so this is safe to call unconditionally.
*/
function runLaunch$1(adapter, exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this wezterm pane — wezterm has no --env flag on any space-creating command
`);
		return;
	}
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/** One `wezterm cli list --format json` call, parsed defensively — never throws on bad output. */
function listWeztermPanes(exec) {
	const out = exec("wezterm", [
		"cli",
		"list",
		"--format",
		"json"
	]);
	if (!out) return [];
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return [];
	}
	if (!Array.isArray(parsed)) return [];
	return parsed.filter((p) => p != null && p.pane_id != null && p.tab_id != null && p.window_id != null);
}
/**
* The pane the attached client is on, or `undefined` when nothing answers — the restore target
* `focusOnOpen: 'restored'` reads before an open moves anything.
*
* The FIRST client's pane. This adapter is single-client throughout (`MuxTarget` carries no client
* qualifier any more than it carries a session one), and with several attached there is no "the
* caller's client" for it to prefer. `undefined` when no client is attached — a headless mux server
* reports exactly that — and nothing is restored then, because nothing was stolen from anybody.
*/
function focusedWeztermPane(exec) {
	const focused = listWeztermClients(exec)?.[0]?.focused_pane_id;
	return focused == null ? void 0 : String(focused);
}
/**
* The attached clients, or `undefined` when wezterm could not be asked — and that distinction is the
* whole reason this returns a nullable rather than folding failure into `[]` the way
* `listWeztermPanes` does. Here the two readings differ: `[]` is a real, measured answer (a mux server
* with no client attached prints exactly that) meaning "nobody is viewing anything", while an exec or
* parse failure means "wezterm did not answer". `isPaneFocused` maps both to `undefined` today, so
* nothing turns on it yet; collapsing them would still be throwing away the one fact that lets a
* later caller tell an idle server from a broken one.
*/
function listWeztermClients(exec) {
	const out = exec("wezterm", [
		"cli",
		"list-clients",
		"--format",
		"json"
	]);
	if (out === null) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!Array.isArray(parsed)) return void 0;
	return parsed.filter((c) => c != null && typeof c === "object");
}
/** `cwd` is reported as a `file://` URI; strip the scheme and host down to the bare path. */
function weztermCwd(cwd) {
	if (!cwd) return void 0;
	const match = /^file:\/\/[^/]*(\/.*)$/.exec(cwd);
	return match ? decodeURIComponent(match[1]) : cwd;
}
/**
* `ratio` is the fraction kept by the ORIGINAL pane; `--percent` sizes the NEW one (the issue's own
* probe note, #47) — the same inversion tmux's `-l` needs, unlike herdr's pass-through.
*/
function toWeztermSize(ratio) {
	assertRatioInRange(ratio);
	return String(Math.round((1 - ratio) * 100));
}
/**
* The core vocabulary, realized as raw terminal bytes rather than a backend key NAME — there is no
* send-keys-shaped verb to name a key TO, only `send-text`. Escape sequences are the ANSI/VT100
* "cursor key mode" forms every common shell/program already parses; `Backspace` sends DEL (`\x7f`),
* what most terminals emit for that key today (probed, not read off any wezterm spec — wezterm ships
* no such table because it has no key-name CLI surface to spec).
*
* `Home`/`End`/`Delete`/`Insert`/`PageUp`/`PageDown` are extras beyond the core, included for the
* same reason tmux "knows" `Home` even though the core vocabulary does not name it: these are
* standard-enough ANSI keys that encoding them costs nothing extra and a caller reaching for one
* should not silently get the literal word typed instead.
*/
const WEZTERM_KEY_BYTES = {
	Up: "\x1B[A",
	Down: "\x1B[B",
	Right: "\x1B[C",
	Left: "\x1B[D",
	Enter: "\r",
	Escape: "\x1B",
	Tab: "	",
	Space: " ",
	Backspace: "",
	"C-c": "",
	F1: "\x1BOP",
	F2: "\x1BOQ",
	F3: "\x1BOR",
	F4: "\x1BOS",
	F5: "\x1B[15~",
	F6: "\x1B[17~",
	F7: "\x1B[18~",
	F8: "\x1B[19~",
	F9: "\x1B[20~",
	F10: "\x1B[21~",
	F11: "\x1B[23~",
	F12: "\x1B[24~",
	Home: "\x1B[H",
	End: "\x1B[F",
	Delete: "\x1B[3~",
	Insert: "\x1B[2~",
	PageUp: "\x1B[5~",
	PageDown: "\x1B[6~"
};
/**
* One spelling of the capture, taken by `read` for the snapshot AND for its one-row-deeper truncation
* probe, so the two differ only in the number they are meant to disagree about.
*
* `--start-line` counts backward into scrollback from 0 (the top of the visible screen); the end
* defaults to the bottom of the screen. Negative-N approximates "last N lines" the way tmux's `-S -N`
* does, though the two are not guaranteed to line up cell-for-cell. `lines` omitted is WezTerm's own
* default window — the visible screen, with no `--start-line` at all.
*/
function getText(exec, target, lines) {
	const args = [
		"cli",
		"get-text",
		"--pane-id",
		target.id
	];
	const start = lines === "all" ? FULL_SCROLLBACK_LINES : lines;
	if (start != null) args.push("--start-line", String(-start));
	return exec("wezterm", args) ?? "";
}
/**
* Zellij backend — detected via `$ZELLIJ`. Drives Zellij's built-in multiplexer through `zellij
* action …` (https://zellij.dev/documentation/cli-actions), the same synchronous-CLI shape tmux,
* herdr and wezterm already give `Exec`.
*
* Requires **Zellij ≥ 0.45.0**. The whole per-pane-addressable surface this adapter stands on landed
* in 0.44.0 (2026-03-23): `--pane-id` across the action verbs, `list-panes --json`, ids returned from
* `new-pane`/`new-tab`, and `focus-pane-id` (0.44.1). Before that release Zellij's CLI was almost
* entirely FOCUS-relative — no stable per-pane handle — and no faithful adapter was possible. On an
* older binary these commands fail and the adapter surfaces the failure rather than silently
* mis-targeting the focused pane.
*
* The floor moved from 0.44.1 to **0.45.0** (2026-08-20) for `--no-focus`, which is what lets this
* backend answer `focusOnOpen` at all. Raising it rather than keeping the old
* focus-stealing path as a fallback, for four reasons that compound:
*
* - The seam member is a **static declaration**, like `canSizeSplits` and `canFloatPanes` — there is
*   no runtime probe behind any of them. An adapter cannot declare `true` and then quietly degrade on
*   an old binary without lying in precisely the way the declaration exists to prevent, and a
*   conditional value has nowhere to live.
* - Version-probing to decide would be a NEW behavior for this file, which reads no version anywhere,
*   and would cost an exec on every open to pre-empt a failure zellij already reports precisely.
* - A fallback would be a second code path that nothing here can ever exercise: there is no zellij on
*   the machine this was written on, and the integration suite skips its rows without one (issue
*   #125). Untested code guarding an untestable condition is a liability, not a safety net.
* - The 0.44 failure is LOUD and creates nothing. Zellij's CLI parses in clap's strict mode (the
*   v0.45.0 tree sets no `ignore_errors`, `allow_hyphen_values`, `allow_external_subcommands`, or
*   `trailing_var_arg` anywhere in `zellij-utils/src/cli.rs`), so an unknown `--no-focus` is a parse
*   error on stderr and a nonzero exit — surfaced by the `withReason` throw in `open`, which names the
*   command. There is no silent wrong-pane for it to become, which is the one failure mode worth
*   engineering against. tmux sets this precedent exactly: `new-pane` is declared unconditionally and
*   an older binary fails with tmux's own `unknown command`.
*
* **The 0.45.0 surface is UNVERIFIED against a running binary** — read out of the v0.45.0 source tree
* (`zellij-utils/src/cli.rs`, `zellij-server/src/route.rs`), not driven. Everything below attributed
* to 0.44.3 was driven, and stays driven; the two claims are kept apart on purpose.
*
* Originally probed from the Zellij docs + CHANGELOG alone; now **driven against a live 0.44.3
* binary** by `mux.zellij.integration.test.ts`, so the command shapes below carry the same
* verified-against-a-real-binary claim `session.tmux.ts`/`session.herdr.ts` make. What the live probe
* changed, and what a doc probe could not have known:
*
* - The id forms are confirmed and asymmetric: `new-pane` prints the PREFIXED `terminal_N`, while
*   `list-panes --json` reports `id` as a BARE integer. `samePane` is what makes those the same pane,
*   so it is load-bearing rather than defensive.
* - That bare integer is NOT unique: a live session reports `id: 0` for both its suppressed
*   `zellij:link` PLUGIN pane and its first terminal pane. The number is unique only within a kind,
*   and `is_plugin` is what says which kind — so `listZellijPanes` qualifies every bare id to
*   `terminal_N`/`plugin_N` before anything compares or reports it. Both prefixed forms are what
*   `--pane-id` itself accepts, and a bare `N` addresses the TERMINAL pane (verified: renaming
*   `--pane-id 3` renames terminal 3 and leaves plugin 3 alone), which is exactly the fold
*   `normalizePaneId` makes.
* - Which `list-panes --json` field names are real, and what each one carries. The label guard reads
*   `terminal_command`, not `pane_command` — a doc probe had that one backwards; see `ZellijPane`.
*   `pane_cwd` and `pane_command` are real too, and both are present ONLY on a terminal pane: a
*   plugin pane's record omits the keys entirely, which is how a probe that sampled one concluded
*   the fields did not exist at all. That is the failure mode of a doc probe, and the reason this
*   file now has a suite.
* - `new-pane --direction` requires an attached client focused on a TERMINAL pane, and fails
*   SILENTLY without one — it prints a plausible new pane id and exits 0 having created nothing.
*   Re-probed against 0.44.3 with the client parked on zellij's own release-notes PLUGIN pane, which
*   is where a fresh attach lands: the split printed `terminal_2`, exited 0, and the pane count did
*   not move. `open()` does not propagate that phantom — see `openedForPane`, which now believes a
*   reported id only where it names a pane that was NOT already standing.
* - **A `zellij action` reply can be delivered to the WRONG command**, and **a session no client has
*   ever attached to reports `list-panes --json` as an empty ARRAY** rather than as an error. Both
*   are the reason this file retries a listing instead of reading one empty answer as the truth; see
*   `LIST_PANES_ATTEMPTS` for the repro behind the first and `mux.zellij.integration.test.ts`'s
*   readiness gate for the second. So the older claim that every verb but `--direction` works against
*   a client-less session is wrong: the listing is silent there, and everything in this file that
*   resolves an id reads the listing.
* - **A `zellij action` can fail its own PRE-FLIGHT and never reach the server at all**, while the
*   session is up and answers correctly a millisecond later. Driven on a live 0.45.0 under CPU
*   contention: 2 bad answers in 600 `list-clients` calls — one exit-1 `There is no active session!`
*   with an explicit `--session` naming that live session, one that exited **0 printing nothing** —
*   and both correct on an immediate re-ask. `zellij list-sessions` polled 400 times against an idle
*   server never missed, which is what makes this the busy-server probe rather than a stale socket.
*   `ACTION_ATTEMPTS` is what this file does about it, and issue #115 is what it cost before that.
*
* Real capability shape that fell out of the probe:
*
* - **The session is the workspace tier, but a SEPARATE session's panes are un-addressable through
*   this seam.** Zellij's native tiers are Session › Tab › Pane, so a `workspace` placement would
*   naturally open a new session (`zellij attach --create-background`). But Zellij pane ids are
*   SESSION-SCOPED — driving another session's pane requires `zellij --session <name> action …` — and
*   `MuxTarget` carries only an opaque pane id, no session. A pane returned from a freshly-created
*   session would therefore fail on the next `write`/`read`/`focus`, which is a trap, not a feature.
*   So this adapter operates within the AMBIENT session: `workspace` collapses to a new **tab**, the
*   same collapse tmux makes for a Window. Unlike tmux, the occupied workspace IS reported —
*   `OpenedPane.workspace` carries the ambient session name (`deps.session`), because every pane
*   genuinely lives in that session. (Lifting the collapse needs a seam change: a session qualifier
*   on `MuxTarget`. Recorded in the ADR log.)
* - **No `--env` on `new-pane`/`new-tab`.** Like wezterm, env is native at no tier, so every open
*   rides the `envFallback` compensation (an `env K=V` prefix on the launch command, or a stderr
*   warning when there is no command to ride).
* - **Tiled splits cannot be sized.** `new-pane`'s `-x/-y/--width/--height` all require `--floating`;
*   a tiled `pane:*` split is always even. So `canSizeSplits` is omitted and a `ratio` is dropped —
*   callers degrade to the even default, the same path the flag's absence already documents.
* - **`new-pane` has no split-TARGET flag.** It splits the focused pane (or the biggest space); the
*   only flag is `--tab-id`. So `from` — which pane a `pane:*` split lands beside — is honored by
*   FOCUSING that pane first, the sole way to choose the split target. That is still a real focus
*   move; what changed in 0.45.0 is that it is now UNDONE, not that it stopped happening. See
*   `focusOnOpen`, and `open` for why `--no-focus` cannot be the answer on that path —
*   it re-anchors the split on the ISSUING pane and would make the focus move pointless and the target
*   wrong.
* - **No pane geometry adapter.** `list-panes --json` does report `pane_x`/`pane_y`, so `regions`
*   (`describeRegion`/`describeWorkspace`) is IMPLEMENTABLE here — unlike wezterm, which lacks
*   position entirely — but the cell-vs-divider semantics of Zellij's rects need a live binary to pin,
*   so it is deliberately left as a follow-up rather than guessed. `template save` refuses on zellij
*   by naming the backend, the same optional-absence it already handles for wezterm.
* - **No git-worktree concept in the CLI.** No `worktree` subcommand, so — like tmux and wezterm —
*   this backend never binds one to a workspace; callers fall back to plain git plus `open()`.
*
* Wins Zellij has that wezterm does not: it CAN name a pane (`new-pane --name` / `rename-pane`), and
* it CAN report which pane is focused (`list-panes --json`'s `is_focused`), so `isPaneFocused`
* answers a real value rather than always `unknown`.
*/
/**
* Build the Zellij adapter over its injected effects. The only effect it takes is `session` — the
* ambient Zellij session name (`$ZELLIJ_SESSION_NAME`), reported as `OpenedPane.workspace` so a
* caller learns which workspace a new pane landed in. Undefined when unknown (the exported singleton),
* in which case `workspace` is simply omitted — the same absent-not-false convention the seam uses
* elsewhere. Exported as a factory (with `zellijMuxAdapter` binding the effect-less one) so
* `backend.ts` can bind the real session name off `env` at resolution, exactly the seam `Exec` and
* wezterm's `newId` already are.
*/
function createZellijAdapter(deps) {
	const adapter = {
		name: "zellij",
		canFloatPanes: true,
		/**
		* Every route this adapter can take ends with the caller's focus where it started, which is the
		* end-state the seam declares — NOT "focus never moves at any instant", which zellij cannot offer
		* on the one route that has to choose a split target. Two different mechanisms get there, and
		* which one applies is decided by whether `from` was named:
		*
		* - **No target to choose** (`new-tab`, and `new-pane` with no `from`): `--no-focus`, and nothing
		*   moves at all. Zellij 0.45.0's flag, on the verbs this adapter uses.
		* - **A named `from`**: focus it, split it, then focus back to the pane that was focused before —
		*   a real, visible round trip. `--no-focus` is deliberately NOT passed here; see `open`, where
		*   passing it would silently split the WRONG pane.
		*
		* **Written blind, now driven in CI.** There is no zellij on the machine this was written on, so
		* `--no-focus` was read out of the v0.45.0 source tree (`zellij-utils/src/cli.rs`, the
		* `no_focus: bool` field on `CliAction::NewPane`/`NewTab`) rather than off a live `--help`. CI's
		* live-backends job pins 0.45.0 and runs `mux.zellij.integration.test.ts` against it, where two
		* rows assert the CLIENT does not move — one per mechanism above. That is the evidence for this
		* boolean. A LOCAL run is not: the suite skips every row when no binary is present and still
		* reports green (issue #125).
		*/
		/**
		* `true` — `zellij action toggle-fullscreen -p <pane-id>`, zellij's name for the same thing.
		* Verified live on 0.45.0 (the version CI pins) rather than read out of the source, which is what
		* `canFloatPanes` and `focusOnOpen` above had to settle for: driving it against a
		* three-terminal-pane tab flipped that pane's `is_fullscreen` in `list-panes --json` and back.
		*
		* Declared despite the verb being a TOGGLE, because zellij also REPORTS the state the toggle has
		* to be guarded by (`is_fullscreen`, per pane, free in the listing this adapter already makes).
		* That combination is what the flag actually claims — see `mux.tmux.ts`'s note.
		*/
		canZoomPanes: true,
		/**
		* `'restored'`, and the change from the old boolean `true` is a correction rather than a
		* downgrade. Both of this backend's routes end with focus where they found it, but only one of
		* them never moves it: with no `from`, `new-pane --no-focus` means nothing moves at any instant;
		* with a `from`, the anchor pane is FOCUSED first (zellij's `new-pane` has no split-target
		* flag), the pane is opened, and `focus-pane-id` puts the client back.
		*
		* The boolean had one value for both and so declared the same thing tmux declares, which is not
		* what a human watching sees. `'restored'` says the visible truth: a flicker, then home.
		* `'preserved'` would be the claim that no instant of this open shows the user somewhere else,
		* and on the `from` path that is false.
		*/
		focusOnOpen: "restored",
		open(exec, opts) {
			const at = opts.at ?? "tab";
			if (at === "tab" || at === "workspace") {
				const args = [
					"action",
					"new-tab",
					"--no-focus",
					"--cwd",
					opts.cwd
				];
				if (opts.label) args.push("--name", opts.label);
				const before = paneIdSet(exec);
				const out = exec("zellij", args);
				if (out === null) throw new Error(withReason(exec, "zellij action new-tab failed"));
				const opened = openedForTab(exec, out.trim(), before, deps.session);
				runLaunch(adapter, exec, opened, opts.env, opts.launch);
				return opened;
			}
			const before = paneIdSet(exec);
			const restoreTo = opts.from ? clientPane(exec) : void 0;
			if (opts.from) focusClientOn(exec, opts.from.id);
			const placement = at === "pane:float" ? ["--floating"] : ["--direction", at === "pane:down" ? "down" : "right"];
			const focusFlag = opts.from ? [] : ["--no-focus"];
			const args = [
				"action",
				"new-pane",
				...placement,
				...focusFlag,
				"--cwd",
				opts.cwd
			];
			if (opts.label) args.push("--name", opts.label);
			const out = exec("zellij", args);
			if (out === null) throw new Error(withReason(exec, "zellij action new-pane failed"));
			const opened = openedForPane(exec, out.trim(), before, deps.session);
			if (restoreTo) focusClientOn(exec, restoreTo);
			runLaunch(adapter, exec, opened, opts.env, opts.launch);
			return opened;
		},
		rename(exec, target, tier, name) {
			if (tier === "tab") {
				zellijAction(exec, [
					"action",
					"rename-tab-by-id",
					target.id,
					name
				]);
				return;
			}
			zellijAction(exec, [
				"action",
				"rename-pane",
				"--pane-id",
				target.id,
				name
			]);
		},
		group() {},
		sendText(exec, target, text) {
			zellijAction(exec, [
				"action",
				"write-chars",
				"--pane-id",
				target.id,
				text
			]);
		},
		sendKeys(exec, target, keys) {
			zellijAction(exec, [
				"action",
				"send-keys",
				"--pane-id",
				target.id,
				...keys.map(toZellijKey)
			]);
		},
		submit(exec, target, text) {
			if (!text) {
				adapter.sendKeys(exec, target, ["Enter"]);
				return;
			}
			adapter.sendText(exec, target, text);
			adapter.sendKeys(exec, target, ["Enter"]);
		},
		read(exec, target, opts) {
			if (opts?.lines === "all") {
				const text = zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "";
				return opts.truncation ? {
					text,
					truncated: false
				} : { text };
			}
			if (opts?.lines != null) {
				const full = zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "";
				const text = lastLines(full, opts.lines);
				return opts.truncation ? {
					text,
					truncated: isReadTruncated(text, full)
				} : { text };
			}
			const text = zellijAction(exec, [
				"action",
				"dump-screen",
				"--pane-id",
				target.id
			]) ?? "";
			if (!opts?.truncation) return { text };
			return {
				text,
				truncated: isReadTruncated(text, zellijAction(exec, [
					"action",
					"dump-screen",
					"--pane-id",
					target.id,
					"--full"
				]) ?? "")
			};
		},
		waitForOutput(exec, target, opts) {
			return pollForOutput(adapter, exec, target, opts);
		},
		focus(exec, target) {
			zellijAction(exec, [
				"action",
				"focus-pane-id",
				target.id
			]);
		},
		teardown(exec, target) {
			zellijAction(exec, [
				"action",
				"close-pane",
				"--pane-id",
				target.id
			]);
		},
		paneExists(exec, target) {
			return listZellijPanes(exec).some((p) => samePane(p.id, target.id));
		},
		isPaneFocused(exec, target) {
			if (!listZellijPanes(exec).find((p) => samePane(p.id, target.id))) return void 0;
			const client = clientPane(exec);
			if (client === void 0) return void 0;
			return samePane(client, target.id);
		},
		/**
		* `focus-pane-id` and THEN `toggle-fullscreen -p <id>` — both calls, and the first is not
		* redundant. Measured on a live 0.45.0: with `terminal_1` fullscreen, `toggle-fullscreen -p
		* terminal_2` simply LEFT fullscreen — every pane came back `is_fullscreen: false` and
		* `terminal_1` kept the focus — so naming the pane does not transfer the zoom any more than it
		* does on tmux. `focus-pane-id terminal_2` first unfullscreens the tab and moves the focus, and
		* the toggle that follows then fullscreens the right pane.
		*
		* That focus move is why zooming moves the user here, which `MuxAdapter.setPaneZoom` declares
		* rather than compensates — and note it is unavoidable rather than chosen: a bare
		* `toggle-fullscreen -p <id>` on an un-fullscreened tab already focuses the pane it zooms
		* (measured: the client moved from `terminal_0` to `terminal_2`). There is nothing focus-
		* preserving to prefer, and `--no-focus` — which `open` leans on — is not a flag this verb has.
		*
		* Unzooming needs no focus call: the guard has already established that this pane is the
		* fullscreen one, and on zellij the fullscreen pane is the focused one.
		*
		* The state is read first because the seam's member is absolute and this verb is a toggle; a
		* pane already in the requested state issues nothing.
		*/
		setPaneZoom(exec, target, zoomed) {
			if (adapter.isPaneZoomed(exec, target) === zoomed) return;
			if (zoomed) focusClientOn(exec, target.id);
			if (zellijAction(exec, [
				"action",
				"toggle-fullscreen",
				"-p",
				target.id
			]) === null) throw new Error(`zellij could not ${zoomed ? "zoom" : "unzoom"} pane ${target.id}`);
		},
		/**
		* `is_fullscreen`, per pane, off the `list-panes --json` call this adapter already makes — a
		* genuinely per-pane flag, unlike tmux's window-scoped one, so no conjunction is needed. Verified
		* live on 0.45.0: exactly one record carried `is_fullscreen: true` while a pane was zoomed, and
		* every record read `false` otherwise.
		*
		* Unresolvable (no matching record) answers `undefined`, never a false `false` — a caller cannot
		* tell "not zoomed" from "pane gone" here, the same rule `isPaneFocused` follows.
		*/
		isPaneZoomed(exec, target) {
			const found = listZellijPanes(exec).find((p) => samePane(p.id, target.id));
			if (!found) return void 0;
			return found.is_fullscreen === true;
		},
		/**
		* Refused BY NAME. zellij can rotate a pane within its tab and cannot send one to another tab
		* at all, so there is nothing here to render a destination with — see the declaration above for
		* the inventory read that settles it.
		*
		* Emulating it would mean opening a fresh pane at the destination and closing this one, which
		* loses the process, the scrollback and the identity the caller was moving — the substitution
		* `MuxAdapter.movePane` exists to refuse. `canMovePanes`'s absence is the declaration; this is
		* the enforcement, and both are needed for the reason `open`'s float refusal spells out: a
		* pre-flight check is not on the path a library caller takes.
		*/
		movePane() {
			refusePaneMove("zellij");
		},
		/** Refused BY NAME, for `movePane`'s reason — 0.45.0 has no break-out verb at any spelling. */
		breakPane() {
			refusePaneBreak("zellij");
		},
		listPanes(exec) {
			return listZellijPanes(exec).map((p) => {
				const pane = {
					id: p.id,
					mux: "zellij",
					floating: p.is_floating === true
				};
				if (p.pane_cwd) pane.cwd = p.pane_cwd;
				const label = zellijLabel(p.title, p.terminal_command);
				if (label) pane.label = label;
				return pane;
			});
		}
	};
	return withJumpHistory(adapter);
}
createZellijAdapter({});
/**
* How many times a listing is re-asked before it is reported as empty, and how many times an open
* re-looks for the pane it just made.
*
* Both exist for ONE verified defect in zellij 0.44.3's CLI, which no amount of adapter care can
* prevent and every verb here rides on: **a `zellij action` reply can be delivered to the wrong
* command.** Driven under CPU contention, a command exits 0 having printed NOTHING, and the reply it
* should have received arrives on the stdout of the command issued after it. Reproduced by
* alternating `new-tab` and `list-panes --json` 40 times on a loaded 2-core box — twice in 40, the
* `new-tab` printed an empty string and the `list-panes` that followed it printed `27`. Two hundred
* back-to-back `list-panes --json` calls with no mutating verb between them lost nothing, so it is
* the mutating verbs that open the window.
*
* The consequences land squarely here. An empty reply to `list-panes --json` is not an empty session
* — a live zellij session always has at least one pane — so reading it as one made every id
* resolution in this file fail at once. And an id printed by `new-pane`/`new-tab` may belong to the
* PREVIOUS command, so it can name a pane that has been standing all along.
*
* A retry is the honest remedy because the loss is per-call and independent: the same read reissued
* answers. These are ceilings on a wedged server, not a wait that decides a pass.
*
* What a retry CANNOT reach, stated so a caller knows the edge: a misdelivered reply may also be a
* valid pane array — an older one, which simply does not carry a pane opened since. Nothing in the
* shape of that answer marks it stale, so `listPanes` cannot reject it and a single negative read
* (`paneExists`, `isPaneFocused`) can be wrong. A caller that needs certainty on this backend re-asks;
* `mux.zellij.integration.test.ts` does exactly that.
*/
const LIST_PANES_ATTEMPTS = 3;
const OPEN_RESOLVE_ATTEMPTS = 10;
/**
* How many times a `zellij action` that came back with NOTHING AT ALL is re-issued — the second half
* of the same lossiness `LIST_PANES_ATTEMPTS` stands in front of, and the one that made this backend's
* real-boundary suite flaky (issue #115).
*
* The failure is zellij's own PRE-FLIGHT, not the action. `zellij action` enters
* `send_action_to_session`, which calls `get_active_session()` **before** it honors `--session`
* (v0.45.0 `src/commands.rs`). That walks the socket dir and probes every session with
* `assert_socket` — connect, send `ClientToServerMsg::ConnStatus`, and require a `Connected` message
* back; `None | Some((_, _)) => false` (v0.45.0 `zellij-utils/src/sessions.rs`), so a reply that is
* late, lost, or simply something else drops a LIVE session off the list. An empty list is
* `ActiveSession::None`, and the CLI prints `There is no active session!` and exits 1 — with an
* explicit `--session` naming a session that is up and answering a millisecond later.
*
* Measured against a live 0.45.0 under CPU contention (40 spinners on 16 cores, the shape a loaded CI
* runner has): 2 bad answers in 600 `list-clients` calls — one that exit-1 `There is no active
* session!`, one that exited **0 printing nothing at all** — and BOTH answered correctly when the same
* command was re-asked immediately. `zellij list-sessions` polled 400 times against an idle server
* never missed, which is what says this is the busy-server probe rather than a stale socket file.
*
* So a re-ask here is not a retry that waits out an assertion: a command that failed its pre-flight
* never reached the server and therefore did not happen, and re-issuing it COMPLETES one operation
* rather than repeating one. That is also why it is safe on `rename-pane`, `focus-pane-id`,
* `close-pane`, `write-chars` and `toggle-fullscreen` alike — including the one verb that is a
* TOGGLE, which a repeat would otherwise undo.
*
* Deliberately NOT used on `new-pane`/`new-tab`, the only verbs that CREATE. The argument above says
* nothing was created when the client exited nonzero, but "probably nothing" is not good enough for a
* verb whose repeat leaves a stray pane behind, and those two already fail LOUDLY by name rather than
* as a plausible wrong answer — the failure shape this file is built to prefer.
*/
const ACTION_ATTEMPTS = 3;
/**
* One `zellij action`, re-issued while it answers nothing at all — see `ACTION_ATTEMPTS` for the
* pre-flight failure this stands in front of and for why re-issuing is sound.
*
* `null` only when every attempt came back `null`, which is then a real failure the caller reports.
*/
function zellijAction(exec, args) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		const out = exec("zellij", args);
		if (out !== null) return out;
	}
	return null;
}
/**
* One `zellij action list-panes --json` read, parsed defensively — `undefined` for output that is not
* a pane array, so a caller can tell "zellij did not answer" from "zellij answered, with no panes".
* Every id is QUALIFIED on the way out (see `zellijPaneId`), so what this returns — and therefore
* what `LivePane.id` carries and what `samePane` compares — names exactly one live pane.
*/
function readZellijPanes(exec) {
	const out = exec("zellij", [
		"action",
		"list-panes",
		"--json"
	]);
	if (!out) return void 0;
	let parsed;
	try {
		parsed = JSON.parse(out);
	} catch {
		return;
	}
	if (!Array.isArray(parsed)) return void 0;
	return parsed.filter((p) => p != null && p.id != null).map((p) => ({
		...p,
		id: zellijPaneId(p.id, p.is_plugin)
	}));
}
/**
* The id a listing record is reported under — qualified by KIND, because zellij's bare number is not
* unique. Plugin panes and terminal panes are numbered in separate spaces, so a live session reports
* `id: 0` for both its suppressed `zellij:link` plugin pane and its first terminal pane; reporting
* both as `'0'` collapsed two genuinely different panes onto one `LivePane.id`, and every resolution
* by id — `paneExists`, `isPaneFocused`, and `openedForPane`'s guard against a phantom `new-pane`
* result — could then land on the wrong one.
*
* A bare integer therefore takes the `terminal_`/`plugin_` prefix its `is_plugin` names, which is the
* form `new-pane` already prints and the form `--pane-id` accepts for BOTH kinds (verified against a
* live 0.44.3). An id that already carries a prefix is left exactly as it is — this qualifies what
* zellij left ambiguous, it does not rewrite what zellij spelled out.
*
* A record with no `is_plugin` at all is read as a terminal pane: that is the same answer
* `normalizePaneId` gives a bare id, and the kind zellij's own bare-id addressing resolves to.
*/
function zellijPaneId(id, isPlugin) {
	const raw = String(id);
	if (!/^\d+$/.test(raw)) return raw;
	return isPlugin === true ? `plugin_${raw}` : `terminal_${raw}`;
}
/**
* The session's panes — never throws on bad output, and never reports a LOST reply as an empty
* session. A read that did not come back as a pane array is simply re-asked (`LIST_PANES_ATTEMPTS`);
* only a session that refuses every time answers `[]`, which is then a real answer rather than a
* dropped one. See `LIST_PANES_ATTEMPTS` for the defect this stands in front of.
*/
function listZellijPanes(exec) {
	for (let attempt = 1; attempt <= LIST_PANES_ATTEMPTS; attempt++) {
		const panes = readZellijPanes(exec);
		if (panes) return panes;
	}
	return [];
}
/**
* The panes standing right now, keyed the way `samePane` compares them — an open's BEFORE side. A
* pane already in this set cannot be the one the open just made, which is the whole check.
*/
function paneIdSet(exec) {
	return new Set(listZellijPanes(exec).map((p) => normalizePaneId(p.id)));
}
/**
* The pane THE CLIENT is on, or `undefined` when nothing answers — the restore target an open that
* moved focus has to land back on.
*
* `zellij action list-clients` prints a header row and then one row per client; the second
* whitespace-separated column is the pane id, in the `terminal_N`/`plugin_N` form `focus-pane-id`
* accepts. The FIRST client row is taken: this adapter is single-client throughout (`MuxTarget`
* carries no client qualifier any more than it carries a session one), and with several attached
* there is no "the caller's client" for it to prefer.
*
* `undefined` means "zellij answered, and NO client is attached" — never "zellij did not answer". The
* two used to collapse onto the same value, and that is the bug behind issue #115's focus-restore
* failure: an `open({ from })` reads this to learn where to put focus back, so a lost answer read as
* "no client" made the restore silently do nothing and left the client on the pane the open created.
* Observed on CI as `expected 'terminal_5' to be 'terminal_0'` — a plausible wrong answer, which is
* the worst shape this file can produce.
*
* The two are told apart by SHAPE. A `list-clients` answer is a `CLIENT_ID`-headed table; anything
* else — the empty string a dropped reply prints, or another command's output — is not an answer at
* all and is re-asked (`ACTION_ATTEMPTS`). A well-formed table with no rows under the header IS an
* answer, and it says nothing is attached, so it returns `undefined` on the first read without
* spending a re-ask on a session that is genuinely client-less.
*/
function clientPane(exec) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		const out = exec("zellij", ["action", "list-clients"]);
		if (out === null || !/^CLIENT_ID\b/.test(out)) continue;
		const row = out.split("\n")[1];
		if (row === void 0) return void 0;
		const id = row.trim().split(/\s+/)[1];
		if (id) return id;
	}
}
/**
* Focus a pane and CONFIRM the client got there, rather than trusting that the verb landed.
*
* `focus-pane-id` returns as soon as the server accepts it, and — per `ACTION_ATTEMPTS` — it may not
* reach the server at all. Its exit code cannot close the gap: measured on 0.45.0 it exits **2** both
* when the pane is ALREADY focused (a success for this purpose) and when the pane does not exist, so
* `setPaneZoom` documents why it goes unchecked. `list-clients` is the observable that does answer,
* and this is where the two callers whose CORRECTNESS depends on the focus having landed read it.
*
* Why those two need it: a `--direction` split issued while the client still sits on the old pane
* splits the wrong pane — or, if that old pane is a plugin pane, fails SILENTLY (this file's header).
* And `toggle-fullscreen -p <id>` on a pane the client is not on, in a tab that already has a
* fullscreen pane, simply LEAVES fullscreen and reports success — issue #115's
* `expected 'false' to be 'true'`, after a 15s poll that never had anything to wait for.
*
* A client-less session answers `undefined` and this returns immediately: there is no client to move,
* nothing could have been stolen, and every caller here degrades to today's fire-and-forget.
*/
function focusClientOn(exec, id) {
	for (let attempt = 1; attempt <= ACTION_ATTEMPTS; attempt++) {
		zellijAction(exec, [
			"action",
			"focus-pane-id",
			id
		]);
		const on = clientPane(exec);
		if (on === void 0 || samePane(on, id)) return;
	}
}
/**
* The TERMINAL panes that appeared since `before` — the only candidates an open can have made.
*
* Plugin panes are excluded because zellij loads them on its own schedule, not the caller's: a tab
* opened by `new-tab` can be carrying a plugin pane in the same listing as its own initial pane, and
* that plugin record can sort FIRST. Resolving an open to it hands the caller a `plugin_N` — an id
* that exists, so nothing downstream refuses it, and that then answers nothing a pane is asked. Seen
* at the real boundary: an `open()` at `tab` returned `plugin_15`, and the `rename()` that followed
* renamed a pane the caller never opened. `new-tab` and `new-pane` both create a TERMINAL pane, so
* the kind is the discriminator, and `is_plugin` is the field that carries it.
*/
function appearedTerminals(exec, before) {
	return listZellijPanes(exec).filter((p) => p.is_plugin !== true && !before.has(normalizePaneId(p.id)));
}
/**
* The `OpenedPane` for a pane `new-pane` just made — resolved against the listing rather than taken
* on the word of the id zellij printed, because that word is not reliable (see
* `LIST_PANES_ATTEMPTS`): the reply may be empty, or may be the PREVIOUS command's, in which case
* `paneId` names a pane that has been standing all along.
*
* So the id is believed only where it names a pane ABSENT from `before` — the phantom guard this file
* has always meant to be, now closed. Where it cannot be believed, the session itself answers: a
* single pane that appeared over this open is unambiguous, and adopting it recovers a reply zellij
* lost instead of failing an open that genuinely happened. That fallback waits one round, so a
* printed id that is merely SLOW to appear still wins over a guess.
*
* Throws rather than guessing a tab: `OpenedPane.tab` is required (every multiplexer has the Tab
* level), and a wrong tab is worse than a loud failure.
*/
function openedForPane(exec, paneId, before, session) {
	for (let attempt = 1; attempt <= OPEN_RESOLVE_ATTEMPTS; attempt++) {
		const appeared = appearedTerminals(exec, before);
		const claimed = paneId ? appeared.find((p) => samePane(p.id, paneId)) : void 0;
		if (claimed?.tab_id != null) return openedPane(paneId, String(claimed.tab_id), session);
		const only = appeared.length === 1 ? appeared[0] : void 0;
		if ((attempt > 1 || !paneId) && only?.tab_id != null) return openedPane(only.id, String(only.tab_id), session);
	}
	throw new Error(paneId ? `zellij did not report a tab for the new pane ${paneId}` : "zellij action new-pane did not report the new pane id, and no new pane appeared");
}
/**
* The `OpenedPane` for a tab `new-tab` just made — its initial pane resolved as the `list-panes`
* record that carries that tab id AND was not already standing. Same reply-delivery defect, same
* shape of answer as `openedForPane`: a `tabId` that names a tab whose panes all predate the open is
* a stale reply, not this tab, and a single pane that appeared over the open answers when the id
* cannot.
*
* Throws rather than guessing: a new tab must have a pane, and a caller handed a tab with no pane
* could neither drive nor name it.
*/
function openedForTab(exec, tabId, before, session) {
	for (let attempt = 1; attempt <= OPEN_RESOLVE_ATTEMPTS; attempt++) {
		const appeared = appearedTerminals(exec, before);
		const claimed = tabId ? appeared.find((p) => p.tab_id != null && String(p.tab_id) === tabId) : void 0;
		if (claimed) return openedPane(claimed.id, tabId, session);
		const only = appeared.length === 1 ? appeared[0] : void 0;
		if ((attempt > 1 || !tabId) && only?.tab_id != null) return openedPane(only.id, String(only.tab_id), session);
	}
	throw new Error(tabId ? `zellij did not report a pane in the new tab ${tabId}` : "zellij action new-tab did not report the new tab id, and no new pane appeared");
}
/**
* Assemble an `OpenedPane`, attaching `workspace` only when the ambient session name is known — the
* absent-not-false convention. Every Zellij pane genuinely lives in a session, so where the name IS
* known this is never absent, on every placement including `pane:*`; where it is not (the effect-less
* singleton), it is omitted rather than reported as a false "none".
*/
function openedPane(id, tab, session) {
	const opened = {
		id,
		tab
	};
	if (session) opened.workspace = session;
	return opened;
}
/**
* Env is native at NO tier on this backend — `new-pane`/`new-tab` take no `--env`, like wezterm. So
* every `open` funnels through the same fallback herdr's worktree route uses: with a launch command,
* env rides in as an `env K=V` prefix; with none, a warning names what did not land. `envFallback` is
* a no-op when there is no env to carry, so this is safe to call unconditionally.
*/
function runLaunch(adapter, exec, target, env, launch) {
	const fallback = envFallback(env, launch);
	if (fallback.kind === "dropped") {
		process.stderr.write(`env (${fallback.variables.join(", ")}) could not be set on this zellij pane — zellij has no --env flag on new-pane/new-tab
`);
		return;
	}
	if (fallback.command !== void 0) adapter.submit(exec, target, fallback.command);
}
/**
* The core key vocabulary's Zellij spelling — a rename table, NOT a validation table: a token outside
* the core is forwarded verbatim (the seam's passthrough), so this must not reject what it does not
* recognize. Only the two members that differ from the core name are listed; `Up` `Down` `Left`
* `Right` `Enter` `Tab` `Space` `Backspace` `F1`–`F12` are already Zellij's own names. Probed from
* Zellij's key-binding vocabulary in the docs, not verified against a live `send-keys`:
*
* - `Escape` → `Esc`: Zellij's key name for that key is `Esc`.
* - `C-c` → `Ctrl c`: Zellij writes a modified key as space-separated words (`"Ctrl a"`, `"Alt Shift
*   b"`), so the whole `Ctrl c` is one argument — the modifier and key are not two keys.
*/
const ZELLIJ_KEY_RENAMES = {
	Escape: "Esc",
	"C-c": "Ctrl c"
};
function toZellijKey(key) {
	return ZELLIJ_KEY_RENAMES[key] ?? key;
}
/**
* A Zellij pane's label — its title, unless that title is the running command Zellij handed an unnamed
* pane. Zellij defaults an unnamed pane's title to its `terminal_command`, so a title equal to it is
* ambient rather than chosen; exporting it would put the same manufactured name on every shell pane,
* exactly the collision tmux's hostname guard exists to prevent. A title that differs from the command
* is one someone set (`new-pane --name`/`rename-pane`), so it is the author's and survives.
*/
function zellijLabel(title, command) {
	return title && title !== command ? title : void 0;
}
/**
* Normalize a pane id to a single canonical form for comparison. Per the Zellij docs a bare integer
* `N` is the same terminal pane as `terminal_N`; `plugin_N` is a distinct space. So a bare id is
* folded to its `terminal_` form and everything else is left as-is — a comparison-only transform,
* never stored (`MuxTarget.id` stays whatever the backend reported).
*/
function normalizePaneId(id) {
	return /^\d+$/.test(id) ? `terminal_${id}` : id;
}
/** Whether two pane ids name the same pane, treating a bare `N` and its `terminal_N` twin as equal. */
function samePane(a, b) {
	return normalizePaneId(a) === normalizePaneId(b);
}
/** The last `n` lines of `text` — `read`'s client-side approximation of a trailing-lines capture. */
function lastLines(text, n) {
	const lines = text.split("\n");
	return lines.slice(Math.max(0, lines.length - n)).join("\n");
}
/** Length of the message prefix used as the staged-text needle. */
const NEEDLE_LEN$1 = 40;
/**
* Whether `message` is still sitting staged in `visible`'s input box (not yet submitted). A real
* submit scrolls the message into the transcript, leaving the bottom input box empty, so the
* needle is absent from the tail; while staged it sits in the bottom input box, so the needle is
* present. `visible` being null/empty means the turn can't be confirmed — treated as still staged
* so callers keep retrying rather than falsely reporting success.
*/
function isStaged(visible, message) {
	if (!visible) return true;
	const needle = message.replace(/\s+/g, " ").trim().slice(0, NEEDLE_LEN$1);
	if (needle === "") return true;
	return visible.split("\n").filter((l) => l.trim() !== "").slice(-5).join(" ").replace(/\s+/g, " ").trim().includes(needle);
}
/**
* This process's own pane, as something `adapter` can address — `MuxOpenOptions.from`'s intended
* argument for a `pane:*` open, so a split lands on the caller rather than on whichever pane the
* user is looking at (see `from`'s note for why each backend's default gets that wrong).
*
* `undefined` when this session is in no pane, or in a pane belonging to a *different* multiplexer
* than `adapter` drives — that mismatch is reachable (a `$TMUX_PANE` inherited into a herdr pane,
* `$CYBER_MUX` overridden to the other backend), and handing one backend the other's pane id would
* turn a self-identity mixup into a split of some unrelated pane. Falling back to the backend's own
* default is the conservative answer: still possibly the wrong pane, but never a foreign id.
*
* A `MuxSession` exposes this bound as `mux.callerPane()`; this free form is for the raw seam.
*/
function callerPane(adapter, env) {
	const self = currentPane(env);
	return self && self.mux === adapter.name ? { id: self.pane } : void 0;
}
// ../../node_modules/.pnpm/cyber-agentkit@2.29.0/node_modules/cyber-agentkit/dist/worktrees.js
/**
* Whether a checkout has uncommitted changes, tracked or untracked, or `undefined` when git could not
* say. `undefined` is not `false`: a caller deciding whether a worktree is safe to reuse must not read
* an unanswered question as a clean tree.
*
* `--untracked-files=all` is explicit because a repo's `status.showUntrackedFiles=no` would otherwise
* hide untracked work.
*/
async function readDirty(worktreeRoot, options) {
	const args = [
		"-C",
		worktreeRoot,
		"status",
		"--porcelain",
		"--untracked-files=all"
	];
	if (options.ignore?.length) args.push("--", ".", ...options.ignore.map((path) => `:(exclude)${path}`));
	const out = await options.exec("git", args);
	return out === null ? void 0 : out.length > 0;
}
/** The default `Exec`: `execFile` with stderr captured, never inherited, because routine failures
* (no `origin/HEAD`, a branch with no upstream) would otherwise spam the caller's terminal. */
const nodeExec = (cmd, args) => new Promise((resolve) => {
	execFile(cmd, [...args], {
		encoding: "utf8",
		maxBuffer: 67108864
	}, (error, stdout) => {
		resolve(error ? null : stdout.trim());
	});
});
/**
* The ref "landed" is measured against: `origin/HEAD` first, because landed means landed upstream,
* then the branch checked out in the primary checkout. Undefined when neither answers.
*/
async function defaultBranchRef(exec, primaryRoot, primaryBranch) {
	return await exec("git", [
		"-C",
		primaryRoot,
		"symbolic-ref",
		"--short",
		"refs/remotes/origin/HEAD"
	]) || primaryBranch;
}
async function readLandedContext(exec, primaryRoot, target, forge) {
	const [merged, goneUpstream] = await Promise.all([readMergedBranches(exec, primaryRoot, target), readGoneUpstreamBranches(exec, primaryRoot)]);
	return {
		exec,
		primaryRoot,
		target,
		merged,
		goneUpstream,
		forge
	};
}
/**
* Runs the signals for one branch in cost order and stops at the first positive. Only `ancestor` may
* seed a `false`; no later signal can turn a `true` into a `false`.
*/
async function resolveLanded(branch, context) {
	if (!branch) return {};
	if (context.merged?.has(branch)) return {
		merged: true,
		signal: "ancestor"
	};
	const seed = context.merged ? { merged: false } : {};
	if (context.goneUpstream?.has(branch)) return {
		merged: true,
		signal: "upstream-gone"
	};
	if (context.target && await isSquashApplied(context.exec, context.primaryRoot, context.target, branch)) return {
		merged: true,
		signal: "squash-patch"
	};
	if (await context.forge?.(branch) === true) return {
		merged: true,
		signal: "forge"
	};
	return seed;
}
async function readMergedBranches(exec, primaryRoot, target) {
	if (!target) return void 0;
	const out = await exec("git", [
		"-C",
		primaryRoot,
		"branch",
		"--format=%(refname:short)",
		"--merged",
		target
	]);
	if (out === null) return void 0;
	return new Set(out.split("\n").map((line) => line.trim()).filter(Boolean));
}
async function readGoneUpstreamBranches(exec, primaryRoot) {
	const out = await exec("git", [
		"-C",
		primaryRoot,
		"for-each-ref",
		"--format=%(refname:short)	%(upstream:track)",
		"refs/heads/"
	]);
	if (out === null) return void 0;
	const gone = /* @__PURE__ */ new Set();
	for (const line of out.split("\n")) {
		const tab = line.indexOf("	");
		if (tab !== -1 && line.slice(tab + 1).trim() === "[gone]") gone.add(line.slice(0, tab));
	}
	return gone;
}
/**
* Whether the branch, collapsed to one synthetic commit (`commit-tree <branch>^{tree} -p <merge-base>`),
* is already applied on `target` by patch id (`git cherry`). Writes one unreferenced commit object that
* ordinary gc collects. The identity is inline because `commit-tree` refuses on a machine with no git
* identity configured, such as a CI runner.
*/
async function isSquashApplied(exec, primaryRoot, target, branch) {
	const base = await exec("git", [
		"-C",
		primaryRoot,
		"merge-base",
		target,
		branch
	]);
	if (!base) return false;
	const synthetic = await exec("git", [
		"-c",
		"user.name=agent-harness",
		"-c",
		"user.email=probe@agent-harness.invalid",
		"-C",
		primaryRoot,
		"commit-tree",
		`${branch}^{tree}`,
		"-p",
		base,
		"-m",
		"agent-harness squash probe"
	]);
	if (!synthetic) return false;
	return (await exec("git", [
		"-C",
		primaryRoot,
		"cherry",
		target,
		synthetic
	]))?.split("\n").some((line) => line.startsWith("-")) ?? false;
}
/**
* The primary checkout's root, from the primary checkout or any linked worktree:
* `--git-common-dir` always points at the primary's `.git`.
*/
async function primaryRoot(options = {}) {
	const commonDir = await (options.exec ?? nodeExec)("git", [
		"-C",
		options.from ?? ".",
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!commonDir) throw new Error(`not inside a git repository: ${resolve(options.from ?? ".")}`);
	return dirname(commonDir);
}
/**
* The single normalization for every path matched against another, so a symlinked repo or macOS's
* `/tmp` → `/private/tmp` still matches. Falls back to `resolve` for a path not on disk.
*/
async function normalizeWorktreePath(path) {
	try {
		return await realpath(path);
	} catch {
		return resolve(path);
	}
}
/** Every worktree of the repo, from `git worktree list --porcelain`, with landed and dirty facts. */
async function listWorktrees(options) {
	const exec = options.exec ?? nodeExec;
	const out = await exec("git", [
		"-C",
		options.primaryRoot,
		"worktree",
		"list",
		"--porcelain"
	]);
	if (!out) return [];
	const primary = await normalizeWorktreePath(options.primaryRoot);
	const entries = await Promise.all(out.split("\n\n").map((record) => record.trim()).filter((record) => record.startsWith("worktree ")).map((record) => parseRecord(record, primary)));
	const target = await defaultBranchRef(exec, options.primaryRoot, entries.find((entry) => !entry.linked)?.branch);
	const context = await readLandedContext(exec, options.primaryRoot, target, options.forge);
	for (const entry of entries) {
		const landed = await resolveLanded(entry.branch, context);
		if (landed.merged !== void 0) entry.merged = landed.merged;
		if (landed.signal !== void 0) entry.mergedSignal = landed.signal;
		if (!entry.prunable) {
			const dirty = await readDirty(entry.root, {
				exec,
				ignore: options.ignore
			});
			if (dirty !== void 0) entry.dirty = dirty;
		}
	}
	return entries;
}
async function parseRecord(record, primary) {
	const lines = record.split("\n");
	const root = await normalizeWorktreePath(unquote$1(lines[0].slice(9)));
	const value = (key) => {
		const line = lines.find((line) => line === key || line.startsWith(`${key} `));
		return line === void 0 ? void 0 : unquote$1(line.slice(key.length + 1));
	};
	const entry = {
		root,
		detached: lines.includes("detached"),
		linked: root !== primary,
		prunable: value("prunable") !== void 0
	};
	const head = value("HEAD");
	if (head) entry.head = head;
	const branch = value("branch")?.replace(/^refs\/heads\//, "");
	if (branch) entry.branch = branch;
	const locked = value("locked");
	if (locked !== void 0) entry.locked = locked;
	return entry;
}
const escapes = {
	a: "\x07",
	b: "\b",
	f: "\f",
	n: "\n",
	r: "\r",
	t: "	",
	v: "\v"
};
/**
* Undo git's C-style quoting, which porcelain applies to a path or lock reason holding a quote,
* backslash, or control character: `"a\"b\n"` → `a"b` plus a newline. Octal escapes are bytes, so a
* quoted UTF-8 name decodes back to its characters.
*/
function unquote$1(text) {
	if (text.length < 2 || !text.startsWith("\"") || !text.endsWith("\"")) return text;
	const bytes = [];
	const body = text.slice(1, -1);
	for (let i = 0; i < body.length; i++) {
		const char = body[i];
		if (char !== "\\") {
			bytes.push(...Buffer.from(char));
			continue;
		}
		const next = body[++i] ?? "";
		const octal = /^[0-7]{3}/.exec(body.slice(i));
		if (octal) {
			bytes.push(Number.parseInt(octal[0], 8));
			i += 2;
		} else bytes.push(...Buffer.from(escapes[next] ?? next));
	}
	return Buffer.from(bytes).toString("utf8");
}
/**
* Where the library puts a repo's worktrees: `<parent>/<repo>.worktrees`, a sibling of the primary
* checkout (E-MUX-2, E-LEG-1). Every worktree the library creates is a slot in this folder.
*/
function worktreesDir(primaryRoot) {
	return join(dirname(primaryRoot), `${basename(primaryRoot)}.worktrees`);
}
/**
* The path of slot `n`: `<parent>/<repo>.worktrees/<repo>-<n>`. The library assigns `n` and the
* caller cannot, so the name stays meaningless and true for the worktree's whole life; what it is
* for lives in its branch and lease holder, which change on reuse (decision 2026-10-05, E-TH-7).
*/
function slotPath(primaryRoot, n) {
	return join(worktreesDir(primaryRoot), `${basename(primaryRoot)}-${n}`);
}
/**
* The slot number of a worktree root, or `undefined` when the root is not one of the library's slots.
* Both paths are normalized (`normalizeWorktreePath`). `n` is a positive integer with no leading
* zero, so `repo-01` is not slot 1.
*/
function slotNumber(primaryRoot, worktreeRoot) {
	if (dirname(worktreeRoot) !== worktreesDir(primaryRoot)) return void 0;
	const prefix = `${basename(primaryRoot)}-`;
	const name = basename(worktreeRoot);
	if (!name.startsWith(prefix)) return void 0;
	const digits = name.slice(prefix.length);
	return /^[1-9]\d*$/.test(digits) ? Number(digits) : void 0;
}
/** The `library` value a lease reason carries. */
const LEASE_LIBRARY = "cyber-agentkit";
/**
* The `library` value leases carried before the library was renamed to cyber-agentkit. Still read, so
* a lock written then stays a lease that `release` can clear; never written.
*/
const LEGACY_LEASE_LIBRARY = "@cyberuni/agent-harness";
/** The lease a lock reason records, or `undefined` when the lock is not this library's. */
function parseLeaseReason(reason) {
	if (!reason) return void 0;
	let value;
	try {
		value = JSON.parse(reason);
	} catch {
		return;
	}
	if (typeof value !== "object" || value === null) return void 0;
	const { library, leaseId, holder } = value;
	if (library !== "cyber-agentkit" && library !== LEGACY_LEASE_LIBRARY) return void 0;
	if (typeof leaseId !== "string" || typeof holder !== "string") return void 0;
	return {
		library,
		leaseId,
		holder
	};
}
/** Classify a worktree's owner from its lock reason and path. Pure: reads nothing from disk. */
function classifyOwner(entry, options) {
	if (parseLeaseReason(entry.locked)) return {
		owner: "self",
		research: ["E-GIT-L1", "E-GIT-L2"]
	};
	if (entry.locked?.startsWith("claude session ")) return {
		owner: "claude-code",
		research: ["E-CC-W4", "E-PROC-CC5"]
	};
	if (!entry.linked) return {
		owner: "user",
		research: []
	};
	if (entry.locked === void 0 && slotNumber(options.primaryRoot, entry.root) !== void 0) return {
		owner: "self",
		research: []
	};
	if (isInside(entry.root, `${options.primaryRoot}${sep}.claude${sep}worktrees`)) return {
		owner: "claude-code",
		research: ["E-CC-W1"]
	};
	if (options.codexHome && isInside(entry.root, `${options.codexHome}${sep}worktrees`)) return {
		owner: "codex",
		research: ["E-CODEX-W1"]
	};
	return {
		owner: "unknown",
		research: []
	};
}
function isInside(path, dir) {
	return path.startsWith(`${dir}${sep}`);
}
/** The default `LeaseFs`, on `node:fs/promises`. */
const nodeLeaseFs = {
	async createExclusive(path, text) {
		try {
			await writeFile(path, text, { flag: "wx" });
			return true;
		} catch (error) {
			if (error.code === "EEXIST") return false;
			throw error;
		}
	},
	async readText(path) {
		try {
			return await readFile(path, "utf8");
		} catch (error) {
			if (error.code === "ENOENT") return void 0;
			throw error;
		}
	},
	async remove(path) {
		try {
			await unlink(path);
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	}
};
/**
* `$GIT_COMMON_DIR/worktrees/<id>/locked` for a linked worktree, or `undefined` when git cannot say.
* The `<id>` is git's admin folder name, which need not match the basename, so it is read from
* `--git-dir` rather than built. When the checkout is gone, `commonDir` finds the admin folder by the
* `gitdir` pointer it keeps, so a lease on a vanished worktree can still be cleared.
*/
async function leaseFile(worktreeRoot, exec = nodeExec, commonDir) {
	const gitDir = await exec("git", [
		"-C",
		worktreeRoot,
		"rev-parse",
		"--path-format=absolute",
		"--git-dir"
	]);
	if (gitDir) return join(gitDir, "locked");
	const admin = commonDir && await adminDirOf(worktreeRoot, commonDir);
	return admin ? join(admin, "locked") : void 0;
}
/** The `worktrees/<id>` folder whose `gitdir` file points at `<worktreeRoot>/.git`. */
async function adminDirOf(worktreeRoot, commonDir) {
	const dir = join(commonDir, "worktrees");
	const target = await dotGitOf(worktreeRoot);
	let ids;
	try {
		ids = await readdir(dir);
	} catch {
		return;
	}
	for (const id of ids) {
		let pointer;
		try {
			pointer = (await readFile(join(dir, id, "gitdir"), "utf8")).trim();
		} catch {
			continue;
		}
		if (await dotGitOf(dirname(pointer)) === target) return join(dir, id);
	}
}
/** `<root>/.git` with the root's existing ancestors resolved, so a vanished root still compares. */
async function dotGitOf(root) {
	return join(await normalizeWorktreePath(dirname(root)), basename(root), ".git");
}
/**
* Claim a worktree: exclusive-create its `locked` file with the lease as a one-line JSON reason, which
* git then honours as a lock (E-GIT-L1, E-GIT-L2, E-GIT-L3), and read it back. `git worktree lock`
* checks then truncates, so it can overwrite a lease created inside its window (E-GIT-L5); the read
* back catches that. `undefined` when the worktree is already locked or the claim was lost.
*/
async function claimLease(worktreeRoot, holder, options = {}) {
	const exec = options.exec ?? nodeExec;
	const fs = options.fs ?? nodeLeaseFs;
	const path = await leaseFile(worktreeRoot, exec);
	if (!path) return void 0;
	const commonDir = await exec("git", [
		"-C",
		worktreeRoot,
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	const lease = {
		worktree: worktreeRoot,
		leaseId: options.leaseId ?? randomUUID(),
		holder,
		commonDir: commonDir ?? void 0
	};
	const reason = {
		library: LEASE_LIBRARY,
		leaseId: lease.leaseId,
		holder
	};
	if (!await fs.createExclusive(path, JSON.stringify(reason))) return void 0;
	return await holdsLease(lease, {
		exec,
		fs
	}) ? lease : void 0;
}
/** Whether the worktree's `locked` file still records this lease. Checked again before a destructive
* step, since a manual `git worktree unlock` or a racing `lock` can take it away (E-GIT-L4, E-GIT-L5). */
async function holdsLease(lease, options = {}) {
	const path = await leaseFile(lease.worktree, options.exec ?? nodeExec, lease.commonDir);
	if (!path) return false;
	return parseLeaseReason(await (options.fs ?? nodeLeaseFs).readText(path))?.leaseId === lease.leaseId;
}
/**
* Give a lease back by deleting the `locked` file, only when it still records this `leaseId`. It does
* not recycle: an occupant such as a judge may still be working there, so the next `acquire` recycles
* after probing.
*/
async function release(lease, options = {}) {
	const exec = options.exec ?? nodeExec;
	const fs = options.fs ?? nodeLeaseFs;
	const path = await leaseFile(lease.worktree, exec, lease.commonDir);
	if (!path || parseLeaseReason(await fs.readText(path))?.leaseId !== lease.leaseId) return {
		released: false,
		reason: "lost"
	};
	await fs.remove(path);
	return { released: true };
}
/**
* Reads processes from a Linux `/proc` (or a mounted copy at `procRoot`). On any other platform the
* default root returns `null`: macOS would need `proc_pidinfo` (E-PROC-OS2), and Windows has no
* documented way to read another process's cwd (E-PROC-OS3).
*/
function procfsProcessSource(procRoot = "/proc") {
	return async () => {
		if (procRoot === "/proc" && process.platform !== "linux") return null;
		let names;
		try {
			names = await readdir(procRoot);
		} catch {
			return null;
		}
		return (await Promise.all(names.filter((name) => /^\d+$/.test(name)).map((name) => readProcess(join(procRoot, name), Number(name))))).filter((info) => info !== void 0);
	};
}
async function readProcess(dir, pid) {
	const [stat, cmdline, exe, cwd, environ] = await Promise.all([
		readText(join(dir, "stat")),
		readText(join(dir, "cmdline")),
		readLink(join(dir, "exe")),
		readLink(join(dir, "cwd")),
		readText(join(dir, "environ"))
	]);
	if (stat === void 0) return void 0;
	const info = {
		pid,
		argv: cmdline ? splitNul(cmdline) : []
	};
	const ppid = Number(stat.slice(stat.lastIndexOf(")") + 2).split(" ")[1]);
	if (Number.isInteger(ppid)) info.ppid = ppid;
	if (exe !== void 0) info.exe = exe;
	if (cwd !== void 0) info.cwd = cwd;
	if (environ !== void 0) {
		const env = {};
		for (const entry of splitNul(environ)) {
			const eq = entry.indexOf("=");
			if (eq > 0) env[entry.slice(0, eq)] = entry.slice(eq + 1);
		}
		info.env = env;
	}
	return info;
}
const splitNul = (text) => text.split("\0").filter((part) => part.length > 0);
async function readText(path) {
	try {
		return await readFile(path, "utf8");
	} catch {
		return;
	}
}
/** The kernel appends ` (deleted)` to a link whose target is gone, as after an in-place
* auto-update of the Copilot CLI (E-PROC-COP1). */
async function readLink(path) {
	try {
		return (await readlink(path)).replace(/ \(deleted\)$/, "");
	} catch {
		return;
	}
}
const base = (path) => path?.slice(path.lastIndexOf("/") + 1);
const exeIs = (info, name) => base(info.exe) === name;
const exeMatches = (info, pattern) => info.exe !== void 0 && pattern.test(info.exe);
const isNode = (info) => exeIs(info, "node") || base(info.argv[0]) === "node";
const argMatches = (info, pattern) => info.argv.some((arg) => pattern.test(arg));
const sessionSignatures = [
	{
		harness: "claude-code",
		research: [
			"E-PROC-CC1",
			"E-PROC-CC2",
			"E-PROC-CC3"
		],
		isSession: (info) => exeMatches(info, /\/claude\/versions\/[^/]+$/),
		link: {
			pid: "CLAUDE_PID",
			id: "CLAUDE_CODE_SESSION_ID"
		}
	},
	{
		harness: "codex",
		research: ["E-PROC-CX1", "E-PROC-CX2"],
		isSession: (info) => exeIs(info, "codex") && !isCodexHelper(info),
		helper: (info) => isCodexHelper(info) ? "session" : void 0,
		link: { id: "CODEX_SESSION_ID" }
	},
	{
		harness: "copilot-cli",
		research: ["E-PROC-COP1", "E-PROC-COP2"],
		isSession: (info) => exeIs(info, "copilot"),
		link: { id: "COPILOT_AGENT_SESSION_ID" }
	},
	{
		harness: "cursor",
		research: [
			"E-PROC-CUR1",
			"E-PROC-CUR3",
			"E-PROC-CUR4"
		],
		isSession: (info) => isCursorAgent(info) && info.env?.AGENT_CLI_SOCKET_PATH === void 0,
		helper: (info) => isCursorAgent(info) && info.env?.AGENT_CLI_SOCKET_PATH !== void 0 ? "session" : void 0,
		link: { id: "CURSOR_CONVERSATION_ID" }
	},
	{
		harness: "opencode",
		research: ["E-PROC-OC1"],
		isSession: (info) => exeIs(info, "opencode"),
		link: { pid: "OPENCODE_PID" }
	},
	{
		harness: "kilo",
		research: ["E-PROC-KILO1"],
		isSession: (info) => exeMatches(info, /\/cli-linux-x64\/bin\/kilo$/) || isNode(info) && argMatches(info, /\/@kilocode\/cli\/bin\/kilo$/),
		link: {
			pid: "KILO_PID",
			id: "KILO_RUN_ID"
		}
	},
	{
		harness: "qwen-code",
		research: ["E-PROC-QWEN1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/qwen-code\/cli-entry\.js$/),
		link: { id: "QWEN_CODE_SESSION_ID" }
	},
	{
		harness: "crush",
		research: ["E-PROC-CRUSH1"],
		isSession: (info) => exeMatches(info, /\/crush\/bin\/crush$/) || isNode(info) && argMatches(info, /\/@charmland\/crush(\/|$)/)
	},
	{
		harness: "gemini-cli",
		research: ["E-PROC-GEM1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/gemini-cli\/bundle\/gemini\.js$/)
	},
	{
		harness: "goose",
		research: ["E-PROC-GOOSE1"],
		isSession: (info) => exeIs(info, "goose") && (info.argv[1] === "run" || info.argv[1] === "session"),
		link: { id: "AGENT_SESSION_ID" }
	},
	{
		harness: "openhands",
		research: ["E-PROC-OH1"],
		isSession: (info) => /^python[\d.]*$/.test(base(info.exe) ?? "") && argMatches(info, /\/openhands$/),
		helper: (info) => exeIs(info, "tmux") && (info.argv.includes("-Lopenhands") || /-L openhands( |$)/.test(info.argv.join(" "))) ? "shared" : void 0
	},
	{
		harness: "cline",
		research: ["E-PROC-CLINE1"],
		isSession: (info) => isClineProcess(info) && !info.argv.includes("--cline-hub-daemon"),
		helper: (info) => isClineProcess(info) && info.argv.includes("--cline-hub-daemon") ? "shared" : void 0
	},
	{
		harness: "augment",
		research: ["E-PROC-AUG1"],
		isSession: (info) => isNode(info) && argMatches(info, /\/@augmentcode\/auggie\/augment\.mjs$/)
	},
	{
		harness: "antigravity-cli",
		research: ["E-PROC-AGY1"],
		isSession: (info) => exeIs(info, "agy"),
		link: { id: "ANTIGRAVITY_CONVERSATION_ID" }
	}
];
function isCodexHelper(info) {
	return base(info.exe) === "codex-code-mode-host" || info.argv.some((arg) => base(arg) === "codex-code-mode-host");
}
function isCursorAgent(info) {
	return isNode(info) && argMatches(info, /(^|\/)cursor-agent$/);
}
function isClineProcess(info) {
	return exeMatches(info, /\/cli-linux-x64\/bin\/cline$/) || isNode(info) && argMatches(info, /\/cline\/bin\/cline$/);
}
/**
* Snapshots processes once and classifies each against the session signature table. Read-only: the
* probe never signals or kills a process. A harness missing from the table is invisible to it.
*/
async function probeProcesses(options = {}) {
	const processes = await (options.source ?? procfsProcessSource())();
	if (processes === null) return {
		verified: false,
		occupancy: (_root, occupancyOptions) => ({
			busy: occupancyOptions?.strict === true,
			verified: false,
			occupants: [],
			lingering: [],
			unlinked: []
		})
	};
	return classify(processes);
}
/**
* The live agent sessions inside a worktree, or `undefined` when the probe could not read this
* platform's processes.
*/
async function occupants(worktreeRoot, options = {}) {
	const probe = await probeProcesses(options);
	if (!probe.verified) return void 0;
	const nested = options.nested && await Promise.all(options.nested.map(normalizeWorktreePath));
	return probe.occupancy(await normalizeWorktreePath(worktreeRoot), { nested }).occupants;
}
function classify(processes) {
	const byPid = new Map(processes.map((info) => [info.pid, info]));
	const sessionOf = /* @__PURE__ */ new Map();
	const helperOf = /* @__PURE__ */ new Map();
	for (const info of processes) for (const signature of sessionSignatures) {
		const scope = signature.helper?.(info);
		if (scope) {
			helperOf.set(info.pid, {
				signature,
				scope
			});
			break;
		}
		if (signature.isSession(info)) {
			sessionOf.set(info.pid, signature);
			break;
		}
	}
	const parentOf = (info) => info.ppid === void 0 || info.ppid === info.pid ? void 0 : byPid.get(info.ppid);
	const groupOf = /* @__PURE__ */ new Map();
	const groupRoot = (info) => {
		const parent = parentOf(info);
		return parent && sessionOf.get(parent.pid) === sessionOf.get(info.pid) ? groupRoot(parent) : info;
	};
	for (const [pid, signature] of sessionOf) {
		const root = groupRoot(byPid.get(pid));
		let group = groupOf.get(root.pid);
		if (!group) {
			group = {
				signature,
				members: [],
				ids: /* @__PURE__ */ new Set()
			};
			groupOf.set(root.pid, group);
		}
		group.members.push(byPid.get(pid));
		groupOf.set(pid, group);
	}
	const groups = [...new Set(groupOf.values())];
	const nearestSession = (info) => {
		const seen = /* @__PURE__ */ new Set();
		for (let parent = parentOf(info); parent && !seen.has(parent.pid); parent = parentOf(parent)) {
			seen.add(parent.pid);
			const group = groupOf.get(parent.pid);
			if (group) return group;
		}
	};
	for (const info of processes) {
		if (sessionOf.has(info.pid)) continue;
		const group = nearestSession(info);
		const idVar = group?.signature.link?.id;
		const id = idVar && info.env?.[idVar];
		if (group && id) group.ids.add(id);
	}
	const liveGroups = (harness) => groups.filter((group) => group.signature.harness === harness);
	const resolveLink = (signature, env) => {
		const live = liveGroups(signature.harness);
		const pidVar = signature.link?.pid;
		if (pidVar && env[pidVar]) {
			const pid = Number(env[pidVar]);
			return live.some((group) => group.members.some((member) => member.pid === pid)) ? "live" : "dead";
		}
		const idVar = signature.link?.id;
		const id = idVar && env[idVar];
		if (!id) return void 0;
		if (live.some((group) => group.ids.has(id))) return "live";
		return live.every((group) => group.ids.size > 0) ? "dead" : "unknown";
	};
	const leftover = (info) => {
		const helper = helperOf.get(info.pid);
		if (helper?.scope === "shared") {
			if (liveGroups(helper.signature.harness).length > 0) return void 0;
			return {
				pid: info.pid,
				argv: info.argv,
				harness: helper.signature.harness,
				reason: "harness-idle"
			};
		}
		if (nearestSession(info)) return void 0;
		if (helper) return {
			pid: info.pid,
			argv: info.argv,
			harness: helper.signature.harness,
			reason: "helper-orphaned"
		};
		if (!info.env) return {
			pid: info.pid,
			argv: info.argv,
			reason: "env-unreadable"
		};
		const links = sessionSignatures.map((signature) => ({
			signature,
			link: resolveLink(signature, info.env)
		})).filter((entry) => entry.link !== void 0);
		if (links.some((entry) => entry.link === "live")) return void 0;
		if (links.length === 0) return {
			pid: info.pid,
			argv: info.argv,
			reason: "no-link"
		};
		const reason = links.every((entry) => entry.link === "dead") ? "session-gone" : "unresolved-link";
		return {
			pid: info.pid,
			argv: info.argv,
			harness: links[0].signature.harness,
			reason
		};
	};
	return {
		verified: true,
		occupancy(worktreeRoot, options = {}) {
			const within = (cwd, root) => cwd !== void 0 && (cwd === root || cwd.startsWith(root.endsWith(sep) ? root : root + sep));
			const inside = (cwd) => within(cwd, worktreeRoot) && !(options.nested ?? []).some((root) => within(cwd, root));
			const found = [];
			for (const group of groups) {
				if (!group.members.some((member) => inside(member.cwd))) continue;
				const session = {
					harness: group.signature.harness,
					pid: (group.members.find((member) => groupRoot(member) === member) ?? group.members[0]).pid,
					pids: group.members.map((member) => member.pid).sort((a, b) => a - b),
					research: group.signature.research
				};
				if (group.ids.size === 1) session.sessionId = [...group.ids][0];
				found.push(session);
			}
			const lingering = [];
			const unlinked = [];
			for (const info of processes) {
				if (sessionOf.has(info.pid) || !inside(info.cwd)) continue;
				const entry = leftover(info);
				if (!entry) continue;
				const report = {
					...entry,
					cwd: info.cwd
				};
				if (info.ppid !== void 0) report.ppid = info.ppid;
				(entry.reason === "session-gone" || entry.reason === "helper-orphaned" || entry.reason === "harness-idle" ? lingering : unlinked).push(report);
			}
			return {
				busy: found.length > 0,
				verified: true,
				occupants: found,
				lingering,
				unlinked
			};
		}
	};
}
async function survey(options) {
	const exec = options.exec ?? nodeExec;
	const primary = await normalizeWorktreePath(options.primaryRoot ?? await primaryRoot({
		from: options.from,
		exec
	}));
	const entries = await listWorktrees({
		primaryRoot: primary,
		exec,
		ignore: options.ignore,
		forge: options.forge
	});
	const base = options.base ?? await defaultBranchRef(exec, primary, entries.find((entry) => !entry.linked)?.branch);
	const codexHome = options.codexHome && await normalizeWorktreePath(options.codexHome);
	let probe = options.probe;
	const verdicts = [];
	for (const entry of entries) {
		const owner = classifyOwner(entry, {
			primaryRoot: primary,
			codexHome
		});
		const verdict = {
			worktree: entry,
			owner,
			verified: true
		};
		verdicts.push(verdict);
		if (!entry.linked) {
			verdict.skip = "primary";
			continue;
		}
		if (owner.owner !== "self") {
			verdict.skip = "foreign";
			continue;
		}
		const lease = parseLeaseReason(entry.locked);
		if (lease) {
			verdict.skip = "leased";
			verdict.holder = lease.holder;
			continue;
		}
		if (entry.prunable) {
			verdict.skip = "prunable";
			continue;
		}
		probe ??= await probeProcesses();
		const nested = entries.map((other) => other.root).filter((root) => root !== entry.root && root.startsWith(entry.root + sep));
		const occupancy = probe.occupancy(entry.root, {
			strict: options.strict,
			nested
		});
		verdict.occupancy = occupancy;
		verdict.verified = occupancy.verified;
		if (occupancy.busy) {
			verdict.skip = occupancy.verified ? "busy" : "unverified";
			continue;
		}
		if (entry.dirty !== false) {
			verdict.skip = "dirty";
			continue;
		}
		if (!await hasLanded(exec, primary, entry, base)) {
			verdict.skip = "unmerged";
			continue;
		}
		if (options.available && !await options.available(entry)) verdict.skip = "rejected";
	}
	return {
		primary,
		exec,
		base,
		entries,
		verdicts
	};
}
/** The branch has landed on the default branch, or HEAD (detached after a recycle) is in `base`. */
async function hasLanded(exec, primary, entry, base) {
	if (entry.merged === true) return true;
	if (!entry.head || !base) return false;
	return await exec("git", [
		"-C",
		primary,
		"merge-base",
		"--is-ancestor",
		entry.head,
		base
	]) !== null;
}
/** The default `WorktreeCreator`: `git worktree add`. */
function gitWorktreeCreator(exec = nodeExec) {
	return async ({ primaryRoot, path, base, branch }) => {
		const args = [
			"-C",
			primaryRoot,
			"worktree",
			"add",
			"--quiet"
		];
		if (!branch) args.push("--detach", path, base);
		else if (await branchExists(exec, primaryRoot, branch)) args.push(path, branch);
		else args.push("-b", branch, path, base);
		if (await exec("git", args) === null) throw new Error(`git worktree add failed: ${path}`);
	};
}
var AcquireError = class extends Error {
	code;
	verdicts;
	constructor(code, message, verdicts) {
		super(message);
		this.code = code;
		this.verdicts = verdicts;
		this.name = "AcquireError";
	}
};
const ATTEMPTS = 3;
/**
* Lease a worktree: recycle an idle one of ours when there is one, otherwise create one at the next
* free slot if under `max`. Never fetches and never kills a process.
*/
async function acquire(options) {
	let verdicts = [];
	for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
		const found = await survey(options);
		verdicts = found.verdicts;
		const { primary, exec, entries } = found;
		if (!found.base) throw new AcquireError("no-base", "no base ref: pass `base` or set origin/HEAD", verdicts);
		const base = await exec("git", [
			"-C",
			primary,
			"rev-parse",
			"--verify",
			"--quiet",
			`${found.base}^{commit}`
		]);
		if (!base) throw new AcquireError("no-base", `base does not resolve to a commit: ${found.base}`, verdicts);
		const idle = verdicts.filter((verdict) => verdict.skip === void 0).sort((a, b) => slotOf(primary, a) - slotOf(primary, b));
		for (const verdict of idle) {
			const result = await recycle(verdict, base, options, exec, primary);
			if (result) return result;
		}
		const slots = entries.filter((entry) => entry.linked && slotNumber(primary, entry.root) !== void 0);
		if (options.max !== void 0 && slots.length >= options.max) throw new AcquireError("pool-full", `all ${options.max} worktrees are in use`, verdicts);
		const lease = await createSlot(primary, base, options, exec, slots);
		if (lease) return {
			...lease,
			reused: false,
			branch: options.branch,
			verified: true,
			lingering: []
		};
	}
	throw new AcquireError("contended", "another caller took every worktree this one tried", verdicts);
}
function slotOf(primary, verdict) {
	return slotNumber(primary, verdict.worktree.root) ?? Number.POSITIVE_INFINITY;
}
async function recycle(verdict, base, options, exec, primary) {
	const entry = verdict.worktree;
	const store = {
		exec,
		fs: options.fs
	};
	const lease = await claimLease(entry.root, options.holder, {
		...store,
		leaseId: options.newLeaseId?.()
	});
	if (!lease) return void 0;
	const head = await exec("git", [
		"-C",
		entry.root,
		"rev-parse",
		"HEAD"
	]);
	const dirty = await readDirty(entry.root, {
		exec,
		ignore: options.ignore
	});
	if (head !== entry.head || dirty !== false || !await holdsLease(lease, store)) {
		await release(lease, store);
		return;
	}
	const git = (...args) => exec("git", [
		"-C",
		entry.root,
		...args
	]);
	const fail = async (message) => {
		await release(lease, store);
		throw new Error(`${message}: ${entry.root}`);
	};
	if (await git("read-tree", "--reset", "-u", base) === null || await git("clean", "-fd") === null) return fail("recycle failed");
	if ((options.branch ? await branchExists(exec, primary, options.branch) ? await git("switch", "--quiet", "--discard-changes", options.branch) : await git("switch", "--quiet", "--discard-changes", "-c", options.branch, base) : await git("switch", "--quiet", "--discard-changes", "--detach", base)) === null) return fail(`recycle could not switch to ${options.branch ?? base}`);
	const result = {
		...lease,
		reused: true,
		branch: options.branch,
		verified: verdict.verified,
		lingering: verdict.occupancy?.lingering ?? []
	};
	const previous = entry.branch;
	if (previous) {
		result.previousBranch = previous;
		if (entry.merged === true && previous !== options.branch) result.previousBranchDeleted = await exec("git", [
			"-C",
			primary,
			"branch",
			"-D",
			previous
		]) !== null;
	}
	return result;
}
async function createSlot(primary, base, options, exec, slots) {
	const used = new Set(slots.map((entry) => slotNumber(primary, entry.root)));
	let n = 1;
	while (used.has(n) || await exists(slotPath(primary, n))) n++;
	const path = slotPath(primary, n);
	const create = options.create ?? gitWorktreeCreator(exec);
	const request = {
		primaryRoot: primary,
		path,
		base,
		branch: options.branch
	};
	try {
		await create(request);
	} catch (error) {
		if (await exists(path)) return void 0;
		throw error;
	}
	let lease;
	try {
		lease = await claimLease(await normalizeWorktreePath(path), options.holder, {
			exec,
			fs: options.fs,
			leaseId: options.newLeaseId?.()
		});
	} catch (error) {
		await undo(options.undoCreate, request);
		throw error;
	}
	if (!lease) await undo(options.undoCreate, request);
	return lease;
}
async function undo(undoCreate, request) {
	try {
		await undoCreate?.(request);
	} catch {}
}
async function branchExists(exec, primary, branch) {
	return await exec("git", [
		"-C",
		primary,
		"rev-parse",
		"--verify",
		"--quiet",
		`refs/heads/${branch}`
	]) !== null;
}
async function exists(path) {
	try {
		await lstat(path);
		return true;
	} catch {
		return false;
	}
}
// ../../node_modules/.pnpm/cyber-mux@0.14.0/node_modules/cyber-mux/dist/worktree.mjs
/**
* This module's own refusals and failures — plain cyber-mux prose, never a dependency's raw words.
* `reportWorktreeFailure` (`cli.ts`) forwards a `WorktreeGitError`'s message onto stdout verbatim
* because it is safe to: everything thrown here is this CLI's own text. Anything else that reaches
* that catch-all (a `session.tmux.ts`/`session.herdr.ts` throw, which embeds the backend's own name
* and its raw stderr via `withReason`) is a different case and is translated, not forwarded.
*/
var WorktreeGitError = class extends Error {};
/** The only worktree backend at MVP — plain `git worktree`. */
const gitWorktreeAdapter = {
	add(exec, opts) {
		const args = [
			"-C",
			opts.primaryRoot,
			"worktree",
			"add",
			"-b",
			opts.branch,
			opts.path
		];
		if (opts.base) args.push(opts.base);
		if (exec("git", args) === null) throw new WorktreeGitError(`git worktree add failed for ${opts.path}`);
		return {
			root: resolve(opts.path),
			branch: opts.branch
		};
	},
	remove(exec, path, opts) {
		if (exec("git", [
			"-C",
			opts.primaryRoot,
			"worktree",
			"remove",
			path,
			"--force"
		]) === null) throw new WorktreeGitError(`git worktree remove failed for ${path}`);
	}
};
/**
* @deprecated Use `primaryRoot({ exec })` from `cyber-agentkit/worktrees` (re-exported here).
*
* Resolve the primary checkout's root regardless of whether the caller's cwd is the primary
* checkout or a linked worktree — `--git-common-dir` always points at the main repo's `.git`.
*/
function resolvePrimaryRoot(exec) {
	const commonDir = exec("git", [
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!commonDir) throw new WorktreeGitError("cannot resolve the primary checkout — not inside a git repository");
	return dirname(commonDir);
}
/**
* Refuse the primary checkout: a spawned session's resolved worktree root must never be the primary
* checkout itself.
*/
function assertDistinctFromPrimary(worktreeRoot, primaryRoot) {
	if (resolve(worktreeRoot) === resolve(primaryRoot)) throw new WorktreeGitError("refusing to run in the primary checkout — spawn a worktree distinct from the primary checkout");
}
// src/mux-env.ts
/**
* Transitional env-normalization seam (mux.feature: "a pane carrying only the legacy fast-path vars
* is still honored"). cyber-mux's own fast-path reads `$CYBER_MUX`/`$CYBER_MUX_PANE` — its
* `currentPane` hardcodes those names (no `envPrefix` override), and `probeMultiplexer`'s `envPrefix`
* option renames the WHOLE pair together, so neither can be steered to fall back onto a
* differently-named legacy pair. Every call into cyber-mux that reads the fast-path
* (`probeMultiplexer`, `currentPane`, `callerPane`, `resolveMuxAdapter`) must be handed this seam's
* output instead of the raw env.
*
* When `$CYBER_MUX`/`$CYBER_MUX_PANE` are both absent and either legacy `$CYBERLEGION_MUX`/
* `$CYBERLEGION_MUX_PANE` var is present, copies the legacy pair onto the current names. Never
* overwrites an already-set current var — the current pair always wins outright the moment either
* half of it is set, exactly matching the frozen precedence chain (mux.feature: "the current
* fast-path vars win over the legacy pair when both are set").
*
* Transitional — deleted once no pre-migration pane (one that only ever exported the legacy pair) is
* still alive.
*/
function normalizeMuxEnv(env) {
	const hasCurrent = env.CYBER_MUX !== void 0 || env.CYBER_MUX_PANE !== void 0;
	const hasLegacy = env.CYBERLEGION_MUX !== void 0 || env.CYBERLEGION_MUX_PANE !== void 0;
	if (hasCurrent || !hasLegacy) return env;
	return {
		...env,
		CYBER_MUX: env.CYBERLEGION_MUX,
		CYBER_MUX_PANE: env.CYBERLEGION_MUX_PANE
	};
}
// src/paths.ts
/** The tracked marker file that makes a hub root initialized (see ensureMarker). */
const MARKER_FILE = "config.json";
/** Where `spawn` stamps that marker inside a worktree it creates, relative to the worktree root. */
const WORKTREE_MARKER = `.agents/cyberlegion/${MARKER_FILE}`;
/** Walk up from `cwd` to the nearest git repo root; fall back to `cwd`. */
function projectRoot(cwd = process.cwd()) {
	let dir = resolve(cwd);
	for (;;) {
		if (existsSync(join(dir, ".git"))) return dir;
		const parent = dirname(dir);
		if (parent === dir) return resolve(cwd);
		dir = parent;
	}
}
/**
* Resolve the cyberlegion hub root. Precedence: explicit --root/--space, then `$CYBERLEGION_ROOT`,
* then the GLOBAL hub `~/.agents/cyberlegion` (addressable across every project and worktree
* boundary — identity/mail/registry state lives here by default; `--space` isolates it), falling
* back to a project-local `.agents/cyberlegion` only when no home directory is resolvable.
*/
function resolveRoot(opts = {}) {
	const env = opts.env ?? process.env;
	const explicit = opts.root ?? opts.space ?? env.CYBERLEGION_ROOT;
	if (explicit) return resolve(explicit);
	const home = homedir();
	if (home) return join(home, ".agents", "cyberlegion");
	return join(projectRoot(opts.cwd), ".agents", "cyberlegion");
}
/**
* Create the tracked `config.json` marker at `root` (a hub root) if it does not already exist.
* Callers pass the root under which the marker should be created/ensured; this mkdir's it as
* needed. Idempotent — never overwrites an existing marker.
*/
function ensureMarker(root) {
	mkdirSync(root, { recursive: true });
	const marker = join(root, MARKER_FILE);
	if (!existsSync(marker)) writeFileSync(marker, `${JSON.stringify({ version: 1 }, null, 2)}\n`);
}
/**
* Thrown when an agent/message id destined to become a filename PATH SEGMENT fails
* `assertSafeId` — see that function's doc for why this rejects rather than encodes.
*/
var InvalidIdError = class extends Error {
	kind;
	value;
	constructor(kind, value) {
		super(`invalid ${kind} ${JSON.stringify(value)} — must not be empty, ".", "..", or contain a path separator`);
		this.kind = kind;
		this.value = value;
		this.name = "InvalidIdError";
	}
};
const UNSAFE_ID = /[\\/\0]/;
/**
* Filename-safety guard for any id that becomes a bare PATH SEGMENT under the hub root — agent ids
* (`agentFile`/`inboxDir`/`dataDir`/`briefFile`) and message ids (`messageFile`). Both are
* effectively user/peer-controlled: an agent id round-trips a caller-supplied `--handle`-adjacent
* value in some flows, and nothing upstream of the store validates it before it reaches a `join()`.
*
* REJECT, don't encode: unlike `sanitizePane` (which deliberately encodes, because a tmux/herdr pane
* locator is an opaque, internally-produced token that only needs to survive as a *lookup key*, not
* round-trip as an identity), an agent/message id is a PRIMARY KEY — `getAgent(id)` must return
* exactly what `putAgent` stored under that same `id`. Silently encoding two different malformed ids
* onto the same sanitized filename would let one caller's write silently clobber or read another's
* record — a worse failure than a loud, immediate refusal. So: empty, `.`, `..`, and any embedded
* path separator (POSIX `/`, Windows `\`) or NUL byte are rejected outright, which also rejects an
* absolute path outright (an absolute path always contains a separator).
*/
function assertSafeId(id, kind) {
	if (!id || id === "." || id === ".." || UNSAFE_ID.test(id)) throw new InvalidIdError(kind, id);
	return id;
}
const paths = {
	agentsDir: (root) => join(root, "agents"),
	agentFile: (root, id) => join(root, "agents", `${assertSafeId(id, "agent id")}.json`),
	panesDir: (root) => join(root, "panes"),
	paneFile: (root, pane) => join(root, "panes", `${sanitizePane(pane)}.id`),
	inboxDir: (root, id) => join(root, "inbox", assertSafeId(id, "agent id")),
	inboxReadDir: (root, id) => join(root, "inbox", assertSafeId(id, "agent id"), "read"),
	dataDir: (root, id) => join(root, "data", assertSafeId(id, "agent id")),
	briefFile: (root, id) => join(root, "data", assertSafeId(id, "agent id"), "brief.md"),
	mainPaneFile: (root) => join(root, "main-pane.id"),
	projectsDir: (root) => join(root, "projects"),
	serviceLeaseFile: (root, project, service) => join(root, "services", assertSafeId(project, "project id"), `${assertSafeId(service, "service name")}.json`),
	projectFile: (root, id) => join(root, "projects", `${assertSafeId(id, "project id")}.json`),
	/** A message's file path within `toId`'s unread/read inbox dir, keyed by its own collision-free
	* id — validated the same as an agent id (it's the same class of risk: a peer- or CLI-controlled
	* string becoming a filename). */
	messageFile: (root, toId, msgId) => join(paths.inboxDir(root, toId), `${assertSafeId(msgId, "message id")}.json`),
	messageReadFile: (root, toId, msgId) => join(paths.inboxReadDir(root, toId), `${assertSafeId(msgId, "message id")}.json`)
};
/** tmux pane ids look like "%3"; make them filesystem-safe. */
function sanitizePane(pane) {
	return pane.replace(/[^A-Za-z0-9_-]/g, "_");
}
// src/worktree-lease.ts
/**
* The two worktree-library calls a unit's lifetime makes: `unit spawn` acquires a worktree, `unit
* close` releases it. Gathered here so a test can stand in for them and drive spawn's routing without
* a real repository behind its faked git.
*/
const libraryLeases = {
	acquire,
	release
};
/** cyberlegion's synchronous `Exec` as the library's asynchronous one, so every git call the library
* makes goes through the same seam spawn's own calls do. */
function asyncExec(exec) {
	return async (cmd, args) => exec(cmd, [...args]);
}
/** The lease holder recorded in a unit's worktree lock: names the tool and the unit, so a person
* reading `git worktree list` can tell which unit holds it. */
function leaseHolder(id) {
	return `cyberlegion:${id}`;
}
/** Paths whose changes do not make a released worktree dirty: the marker spawn stamps is
* cyberlegion's own file, not the unit's work, and counting it would keep every slot from reuse in a
* project that does not track it. */
const LEASE_IGNORE = [WORKTREE_MARKER];
// src/identity.ts
const realExec = nodeExec$1;
/** `currentPane`, narrowed to a backend the registry can actually store a locator under. A caller
* inside a pane-carrying-but-unstorable multiplexer (wezterm/zellij) is simply unpaned here — it can
* still resolve an identity via the `$CYBERLEGION_AGENT_ID` env fallback, it just cannot bind a pane
* locator to it. */
function storablePane(env) {
	const cur = currentPane(normalizeMuxEnv(env));
	return cur && (cur.mux === "tmux" || cur.mux === "herdr") ? {
		mux: cur.mux,
		pane: cur.pane
	} : void 0;
}
/** The calling session's storable pane, resolved the way `register` resolves it: herdr's answer
* when herdr gives a trustworthy one, `$HERDR_PANE_ID` otherwise (#154, #268). */
function callingStorablePane(ctx) {
	return selfPane(storablePane(ctx.env ?? process.env), ctx.exec ?? realExec);
}
/**
* This session's own pane as the multiplexer sees it now. The env names the pane the shell was
* launched in, and for herdr that goes stale: herdr gives a pane a new id when it moves to another
* tab or workspace, while the shell keeps its launch-time `$HERDR_PANE_ID`, and herdr ids recur on a
* hub, so the stale id can be another unit's pane (#154). herdr's `pane current` resolves the
* calling pane itself, so its answer wins on a herdr that answers it truly (0.8.2 on). When herdr
* gives no answer, or an older herdr disagrees with the env, the env id stands. tmux pane
* ids last as long as the pane, so tmux needs no second opinion.
*/
function selfPane(cur, exec) {
	if (cur?.mux !== "herdr") return cur;
	const live = herdrCallingPane(exec);
	if (!live) return cur;
	if (live.pane === cur.pane) return {
		...cur,
		...liveFacts(live)
	};
	if (!herdrReportsCallingPane(exec)) return cur;
	return {
		...cur,
		pane: live.pane,
		...liveFacts(live)
	};
}
function liveFacts(live) {
	return {
		...live.terminal ? { terminal: live.terminal } : {},
		...live.conversation ? { conversation: live.conversation } : {}
	};
}
/** herdr 0.8.2 fixed `pane current` to answer the calling pane; before it, the command answered
* another client's focused pane (herdr #2297), which would misattribute exactly as a stale env id
* does. A version that cannot be read is treated as too old. */
function herdrReportsCallingPane(exec) {
	const m = exec("herdr", ["--version"])?.match(/(\d+)\.(\d+)\.(\d+)/);
	if (!m) return false;
	const [major, minor, patch] = m.slice(1).map(Number);
	return major > 0 || minor > 8 || minor === 8 && patch >= 2;
}
function herdrCallingPane(exec) {
	return herdrPaneAnswer(exec("herdr", ["pane", "current"]));
}
/** Parse a herdr `pane current` / `pane get` answer into its pane id, terminal id, and the agent
* session id herdr resumes the pane with (`agent_session.value`, #242). */
function herdrPaneAnswer(out) {
	if (!out) return void 0;
	try {
		const pane = JSON.parse(out)?.result?.pane;
		const id = pane?.pane_id;
		if (typeof id !== "string" || !id) return void 0;
		const terminal = pane.terminal_id;
		const conversation = pane.agent_session?.value;
		return {
			pane: id,
			...typeof terminal === "string" && terminal ? { terminal } : {},
			...typeof conversation === "string" && conversation ? { conversation } : {}
		};
	} catch {
		return;
	}
}
/**
* The herdr terminal id behind a pane id — what a unit's herdr pane record keys on besides the pane
* id. herdr gives a pane a new id when it moves to another workspace and keeps its terminal id
* (#272; herdr 0.9.5: `pane move wRD:p2 --tab wRE:t1` answered `wRE:p2` on the same `terminal_id`).
* Undefined when herdr does not answer or reports no terminal id.
*/
function herdrTerminalOf(exec, paneId) {
	return herdrPaneAnswer(exec("herdr", [
		"pane",
		"get",
		paneId
	]))?.terminal;
}
/** The pane locator for a pane a spawn or restart just opened: tagged with its multiplexer so the
* unit's own `prune` runs the right liveness check, for herdr carrying the terminal id a move
* keeps, and naming the server it opened on — the opener's own, since the multiplexer CLI addresses
* the server the opener's env names (#241). `null` for a backend a record cannot carry. */
function openedPaneLocator(exec, mux, id, env) {
	if (mux === "tmux") return {
		mux,
		id,
		...muxScope(exec, env, mux, id)
	};
	if (mux !== "herdr") return null;
	const terminal = herdrTerminalOf(exec, id);
	return {
		mux,
		id,
		...terminal ? { terminal } : {},
		...muxScope(exec, env, mux, id)
	};
}
/** The multiplexer server a caller with this env reaches: the herdr socket, or the tmux socket (the
* first field of `$TMUX`). Undefined when the env names none. */
function serverOf(env, mux) {
	if (mux === "herdr") return env.HERDR_SOCKET_PATH || void 0;
	return env.TMUX?.split(",")[0] || void 0;
}
/**
* The server a pane reached from this env lives on, and its session name there (#241): for herdr the
* session whose socket is that server (`herdr session list --json`), for tmux the session holding the
* pane. Each is left out when it cannot be read.
*/
function muxScope(exec, env, mux, paneId) {
	const server = serverOf(env, mux);
	const session = mux === "tmux" ? exec("tmux", [
		"display-message",
		"-p",
		"-t",
		paneId,
		"#{session_name}"
	]) || void 0 : server ? herdrSessionAt(exec, server) : void 0;
	return {
		...server ? { server } : {},
		...session ? { session } : {}
	};
}
/** The name of the herdr session whose socket is `server`, when herdr lists one. */
function herdrSessionAt(exec, server) {
	const out = exec("herdr", [
		"session",
		"list",
		"--json"
	]);
	if (!out) return void 0;
	try {
		const sessions = JSON.parse(out)?.sessions;
		if (!Array.isArray(sessions)) return void 0;
		const name = sessions.find((s) => s?.socket_path === server)?.name;
		return typeof name === "string" && name ? name : void 0;
	} catch {
		return;
	}
}
/**
* A filter for the units whose pane is on the caller's multiplexer server (`unit who --same-server`,
* #241). A unit on another server, on the other multiplexer, with no pane, or whose record names no
* server is left out: a sweep must never act on a unit it cannot place in its own server. Throws for
* a caller in no tmux or herdr pane, or whose env names no server.
*/
function onCallerServer(ctx) {
	const cur = storablePane(ctx.env ?? process.env);
	if (!cur) throw new Error("--same-server needs to run inside a tmux or herdr pane");
	const server = serverOf(ctx.env ?? process.env, cur.mux);
	if (!server) throw new Error(`--same-server cannot tell which ${cur.mux} server this pane is on`);
	return (rec) => rec.pane?.mux === cur.mux && rec.pane.server === server;
}
/** herdr's live panes, from one `herdr pane list`. Empty when herdr gives no list, which says nothing
* about any pane. */
function herdrPanes(exec) {
	const out = exec("herdr", ["pane", "list"]);
	if (!out) return [];
	try {
		const panes = JSON.parse(out)?.result?.panes;
		if (!Array.isArray(panes)) return [];
		const listed = [];
		for (const p of panes) {
			if (typeof p?.terminal_id !== "string" || typeof p?.pane_id !== "string") continue;
			const conversation = p.agent_session?.value;
			listed.push({
				pane: p.pane_id,
				terminal: p.terminal_id,
				...typeof conversation === "string" && conversation ? { conversation } : {},
				...typeof p.agent_status === "string" ? { agentStatus: p.agent_status } : {}
			});
		}
		return listed;
	} catch {
		return [];
	}
}
/** herdr's live panes keyed by terminal id. Empty when herdr gives no list, which says nothing about
* any pane. */
function herdrTerminals(exec) {
	const map = /* @__PURE__ */ new Map();
	for (const p of herdrPanes(exec)) map.set(p.terminal, {
		pane: p.pane,
		...p.conversation ? { conversation: p.conversation } : {}
	});
	return map;
}
/**
* Where a herdr record that carries its terminal id lives now: the pane id herdr lists for that
* terminal (`{ id }`), `'gone'` when herdr answered with a list that lacks the terminal, or
* `undefined` when herdr gave no list. Not called for a record without a terminal id, which keeps
* being judged by its pane id.
*/
function locateTerminal(exec, terminal, cache = {}) {
	cache.terminals ??= herdrTerminals(exec);
	if (cache.terminals.size === 0) return void 0;
	const live = cache.terminals.get(terminal);
	return live ? { id: live.pane } : "gone";
}
/**
* Fill in the conversation of every live herdr unit that has none from the agent session herdr
* reports for its terminal (#242) — the id herdr resumes the pane with, so a unit in an environment
* where its SessionStart hook cannot run still has a findable transcript. One `herdr pane list` read
* covers every unit, and none when no unit lacks one. A unit is matched by its terminal id only, never
* its pane id, which herdr hands out again; one whose record names a server other than the caller's is
* skipped, since the list is the caller's server's. A conversation a unit already carries is kept.
* Best-effort: a caller outside a herdr pane, or a herdr that gives no list, changes nothing.
*/
function fillConversations(ctx) {
	const env = ctx.env ?? process.env;
	if (storablePane(env)?.mux !== "herdr") return;
	const server = serverOf(env, "herdr");
	const wanting = listAgents(ctx.store).filter((a) => !a.conversation && !isSessionIndependent(a) && a.status !== "exited" && a.pane?.mux === "herdr" && !!a.pane.terminal && (!a.pane.server || a.pane.server === server));
	if (wanting.length === 0) return;
	const terminals = herdrTerminals(ctx.exec ?? realExec);
	for (const rec of wanting) {
		const conversation = terminals.get(rec.pane?.terminal)?.conversation;
		if (!conversation) continue;
		rec.conversation = conversation;
		saveAgent(ctx.store, rec);
	}
}
/** Point a record whose herdr pane moved at the pane id it has now, moving its pane pointer with it.
* The old pointer is dropped only while it still names this record, since herdr hands old ids out
* again. */
function followMove(ctx, rec, id) {
	const pane = rec.pane;
	if (!pane || pane.id === id) return;
	if (ctx.store.resolvePaneId(pane.id) === rec.id) ctx.store.removePaneIndex(pane.id);
	rec.pane = {
		...pane,
		id
	};
	saveAgent(ctx.store, rec);
	ctx.store.putPaneIndex(id, rec.id);
}
/** Whether the `grok` executable resolves on PATH — the switch that makes grok a harness and
* cursor its deprecated alias. An injected `exec` is the git/mux seam, not PATH: tests set
* `grokResolves`, and the CLI (no injected exec) probes with `which`. */
function grokExecutableResolves(ctx) {
	if (ctx.grokResolves !== void 0) return ctx.grokResolves;
	if (ctx.exec) return false;
	return Boolean(realExec("which", ["grok"])?.trim());
}
/** The harness names this machine accepts, in the order error messages name them. */
function allowedHarnessNames(grok, sep = " | ") {
	return grok ? `claude${sep}cursor${sep}grok${sep}codex` : `claude${sep}cursor${sep}codex`;
}
/** Map an explicit harness name: grok is unrecognized until its executable resolves, and cursor
* becomes the grok alias when it does. */
function resolveHarnessName(name, grok) {
	if (name === "claude" || name === "codex") return {
		harness: name,
		cursorAlias: false
	};
	if (name === "grok") {
		if (!grok) throw new Error(`unknown --harness "${name}" (expected ${allowedHarnessNames(false)})`);
		return {
			harness: "grok",
			cursorAlias: false
		};
	}
	if (name === "cursor") return grok ? {
		harness: "grok",
		cursorAlias: true
	} : {
		harness: "cursor",
		cursorAlias: false
	};
	throw new Error(`unknown --harness "${name}" (expected ${allowedHarnessNames(grok)})`);
}
const nowIso = (ctx) => new Date(ctx.now?.() ?? Date.now()).toISOString();
function randomId() {
	return randomBytes(8).toString("hex");
}
function loadAgent(store, id) {
	return store.getAgent(id);
}
function saveAgent(store, rec) {
	store.putAgent(rec);
}
function listAgents(store) {
	return store.listAgents();
}
/** Whether the env carries the Grok Build session signal, as cyber-agentkit's `detectHarness` reads it
* (`GROK_AGENT=1`). Any other `GROK*` key, such as an exported `GROK_BUILD_API_KEY`, is not a signal. */
function grokBuildSession(env) {
	return detectHarness$1({ env }).candidates.includes("grok");
}
/** Detect the harness: explicit wins, then env probes, then the tmux pane command. Writes nothing;
* the returned `cursorAlias` is for the caller to speak. */
function detectHarnessResult(explicit, ctx) {
	const grok = grokExecutableResolves(ctx);
	if (explicit) return resolveHarnessName(explicit, grok);
	const env = ctx.env ?? process.env;
	if (env.CLAUDECODE || env.CLAUDE_CODE_ENTRYPOINT) return {
		harness: "claude",
		cursorAlias: false
	};
	if (grok && grokBuildSession(env)) return {
		harness: "grok",
		cursorAlias: false
	};
	if (Object.keys(env).some((k) => k.startsWith("CURSOR"))) return grok ? {
		harness: "grok",
		cursorAlias: true
	} : {
		harness: "cursor",
		cursorAlias: false
	};
	if (Object.keys(env).some((k) => k.startsWith("CODEX"))) return {
		harness: "codex",
		cursorAlias: false
	};
	const pane = env.TMUX_PANE;
	if (pane) return fromPaneCommand((ctx.exec ?? realExec)("tmux", [
		"display-message",
		"-p",
		"-t",
		pane,
		"#{pane_current_command}"
	]), grok);
}
/** Detect the harness to store — the alias flag is on `detectHarnessResult`. */
function detectHarness(explicit, ctx) {
	return detectHarnessResult(explicit, ctx)?.harness;
}
function paneCommandName(cmd) {
	return cmd.trim().split(/[\s/\\]/).filter(Boolean).pop() ?? "";
}
/** Map a pane's running command (or a herdr `agent` string) the same way detection does. */
function fromPaneCommand(cmd, grok) {
	if (!cmd) return void 0;
	const name = paneCommandName(cmd);
	if (name === "cursor-agent" || name.includes("cursor-agent")) return grok ? {
		harness: "grok",
		cursorAlias: true
	} : {
		harness: "cursor",
		cursorAlias: false
	};
	if (name === "grok") return grok ? {
		harness: "grok",
		cursorAlias: false
	} : void 0;
	if (name === "agent") return grok ? {
		harness: "grok",
		cursorAlias: false
	} : {
		harness: "cursor",
		cursorAlias: false
	};
	if (name.includes("cursor")) return grok ? {
		harness: "grok",
		cursorAlias: true
	} : {
		harness: "cursor",
		cursorAlias: false
	};
	if (name.includes("codex")) return {
		harness: "codex",
		cursorAlias: false
	};
	if (name.includes("claude")) return {
		harness: "claude",
		cursorAlias: false
	};
}
/**
* Recover the calling agent's own id, mux-agnostically. Inside any multiplexer pane (tmux or herdr)
* the pane index is authoritative — a pane with no pane entry is simply unregistered and must NOT
* adopt `$CYBERLEGION_AGENT_ID` (that env fallback applies ONLY when the session is in no
* multiplexer pane at all). There is no shared bare "self" file — self-id is always pane-keyed or
* explicit via the env var.
*/
function resolveSelfId(ctx, opts = {}) {
	return resolveSelf(ctx, opts).id;
}
function resolveSelf(ctx, opts = {}) {
	const env = ctx.env ?? process.env;
	const cur = selfPane(currentPane(normalizeMuxEnv(env)), ctx.exec ?? realExec);
	if (!cur) return {
		id: env.CYBERLEGION_AGENT_ID || void 0,
		cur,
		conversation: void 0,
		byConversation: false
	};
	const conversation = opts.conversation || callerConversation(env, cur);
	const byPane = selfIdAt(ctx.store, ctx.exec ?? realExec, cur);
	if (!conversation) return {
		id: byPane,
		cur,
		conversation,
		byConversation: false
	};
	if ((byPane ? loadAgent(ctx.store, byPane) : void 0)?.conversation === conversation) return {
		id: byPane,
		cur,
		conversation,
		byConversation: false
	};
	const holder = conversationHolder(ctx.store, conversation);
	if (holder) return {
		id: holder.id,
		cur,
		conversation,
		byConversation: holder.id !== byPane
	};
	return {
		id: byPane,
		cur,
		conversation,
		byConversation: false
	};
}
/** The harness conversation the calling session is in, when the harness or herdr names it. */
function callingConversation(ctx) {
	return resolveSelf(ctx).conversation;
}
/**
* The harness conversation the caller is in: the harness's own word for it (`$CLAUDE_CODE_SESSION_ID`)
* first, else the agent session herdr reports for the calling pane. It survives a device shutdown and
* a herdr resume, which hand out new terminal ids and may hand out new pane ids (#284).
*/
function callerConversation(env, cur) {
	return env.CLAUDE_CODE_SESSION_ID || cur.conversation || void 0;
}
/** The unit that carries this conversation — the most recently seen one, if a duplicate minted before
* the conversation was recorded carries it too. Standing and service records have no session. */
function conversationHolder(store, conversation) {
	let best;
	for (const a of listAgents(store)) {
		if (a.conversation !== conversation || isSessionIndependent(a)) continue;
		if (!best || a.lastSeen > best.lastSeen) best = a;
	}
	return best;
}
/**
* The unit a pane belongs to. The pane pointer answers first. When herdr named the calling pane's
* terminal, a pointer whose record carries a different terminal is stale (the id was handed to
* this pane after the unit's own pane moved away), and a missing pointer may mean this pane moved:
* either way the record bearing this terminal is the caller (#272). A record without a terminal id
* is trusted by its pointer as before.
*
* A pointer whose record's terminal herdr lists nowhere is not a move: a moved pane keeps its terminal
* live under another pane id. It is a resume, which keeps the pane id and hands it a new terminal, so
* the pointer's unit is the caller and `touch` records the new terminal (#284). A herdr that gives no
* pane list cannot tell a resume from a move, and the pointer stays untrusted.
*/
function selfIdAt(store, exec, cur) {
	const indexed = store.resolvePaneId(cur.pane);
	if (!cur.terminal) return indexed;
	const terminal = indexed ? loadAgent(store, indexed)?.pane?.terminal : void 0;
	if (indexed && (!terminal || terminal === cur.terminal)) return indexed;
	const bearer = listAgents(store).find((a) => a.pane?.mux === "herdr" && a.pane.terminal === cur.terminal)?.id;
	if (bearer) return bearer;
	if (indexed && terminal && locateTerminal(exec, terminal) === "gone") return indexed;
}
/** Register (or idempotently refresh) this session's identity. */
function register(ctx, input) {
	return registerSelf(ctx, input).rec;
}
/**
* `register`, also saying whether it minted a new unit. A session already registered — found by its
* pane, or by its harness conversation after a resume moved it to a pane the unit does not know
* (#284) — refreshes that unit and moves its pane pointer here; only a session nothing identifies
* mints one.
*/
function registerSelf(ctx, input) {
	ctx.store.ensureMarker();
	const env = ctx.env ?? process.env;
	const detected = detectHarnessResult(input.harness, ctx);
	if (!detected) throw new Error(`could not detect harness — pass --harness ${allowedHarnessNames(grokExecutableResolves(ctx), "|")}`);
	const { harness, cursorAlias } = detected;
	const self = resolveSelf(ctx);
	const existingId = self.id;
	const existing = existingId ? loadAgent(ctx.store, existingId) : void 0;
	const id = existing?.id ?? existingId ?? randomId();
	const ts = nowIso(ctx);
	const exec = ctx.exec ?? realExec;
	const cur = selfPane(storablePane(env), exec);
	const conversation = self.conversation ?? existing?.conversation;
	const rec = {
		id,
		handle: input.handle ?? existing?.handle ?? id.slice(0, 6),
		harness,
		cwd: process.cwd(),
		...checkoutFor(ctx.store, exec, id, existing),
		pane: cur ? paneLocator(cur, exec, env) : null,
		status: "active",
		createdAt: existing?.createdAt ?? ts,
		lastSeen: ts,
		...existing?.brief ? { brief: existing.brief } : {},
		...existing?.spawnedBy ? { spawnedBy: existing.spawnedBy } : {},
		...conversation ? { conversation } : {}
	};
	saveAgent(ctx.store, rec);
	const oldPane = existing?.pane?.id;
	if (oldPane && oldPane !== cur?.pane && ctx.store.resolvePaneId(oldPane) === id) ctx.store.removePaneIndex(oldPane);
	if (cur) ctx.store.putPaneIndex(cur.pane, id);
	return {
		rec,
		minted: !existingId,
		cursorAlias
	};
}
/** Build the record's pane locator. `window` is tmux-only; `server` and `session` name where the
* pane lives for either multiplexer (#241). */
function paneLocator(cur, exec, env) {
	if (cur.mux === "tmux") {
		const window = exec("tmux", [
			"display-message",
			"-p",
			"-t",
			cur.pane,
			"#{window_id}"
		]) || void 0;
		return {
			mux: "tmux",
			id: cur.pane,
			...window ? { window } : {},
			...muxScope(exec, env, cur.mux, cur.pane)
		};
	}
	return {
		mux: cur.mux,
		id: cur.pane,
		...cur.terminal ? { terminal: cur.terminal } : {},
		...muxScope(exec, env, cur.mux, cur.pane)
	};
}
/** Derive a standing record's stable id from its handle — same slug rule as `sanitizePane`, prefixed
* so it reads distinct from a random 16-hex session id or a pane pointer. */
function standingId(handle) {
	return `standing-${sanitizePane(handle)}`;
}
/**
* Mint (or idempotently refresh) a standing identity: a session-independent, prune-exempt owner
* inbox keyed by handle, with no pane/tmux/harness. A SIBLING of `register`, not an overload — it
* skips all pane/tmux machinery and harness auto-detection entirely.
*/
function registerStanding(ctx, input) {
	ctx.store.ensureMarker();
	const id = standingId(input.handle);
	return ctx.store.withLock(`presence:${id}`, () => writeStanding(ctx, id, input));
}
function writeStanding(ctx, id, input) {
	const existing = loadAgent(ctx.store, id);
	const ts = nowIso(ctx);
	const rec = {
		id,
		handle: input.handle,
		kind: "standing",
		pane: null,
		harness: void 0,
		cwd: process.cwd(),
		status: "active",
		createdAt: existing?.createdAt ?? ts,
		lastSeen: ts
	};
	if (existing?.presence !== void 0) rec.presence = existing.presence;
	const home = input.home === void 0 ? existing?.home : input.home ?? void 0;
	if (home) rec.home = home;
	saveAgent(ctx.store, rec);
	return rec;
}
/** The checkout `dir` (else the cwd) sits in: its root, its branch, and the repository's primary
* checkout — the same `primaryRoot` spawn records, so a lookup by repository finds a unit in a linked
* worktree by the repository's name rather than the worktree folder's. */
function gitWorktree(exec, dir) {
	const git = dir === void 0 ? exec : (cmd, args) => exec(cmd, cmd === "git" ? [
		"-C",
		dir,
		...args
	] : args);
	const root = git("git", ["rev-parse", "--show-toplevel"]);
	if (!root) return null;
	const branch = git("git", [
		"rev-parse",
		"--abbrev-ref",
		"HEAD"
	]) ?? void 0;
	const primaryRoot = primaryRootHere(git);
	return {
		root,
		...branch !== void 0 ? { branch } : {},
		...primaryRoot !== void 0 ? { primaryRoot } : {}
	};
}
/** The id of the unit, other than `self`, whose record owns the worktree at `root`. */
function ownerOf(store, root, self) {
	const at = resolve(root);
	return listAgents(store).find((a) => a.id !== self && a.worktree?.root && resolve(a.worktree.root) === at)?.id;
}
/** `checkout` as a shared reference, naming the unit that owns it when one does. */
function asShared(store, checkout, self) {
	const owner = ownerOf(store, checkout.root, self);
	return {
		...checkout,
		...owner ? { owner } : {}
	};
}
/** The checkout a `--cwd` spawn opens into, as a shared reference — spawn created none, so the unit
* owns none, whoever does. `undefined` when `dir` is in no git checkout. */
function sharedCheckoutAt(store, exec, dir) {
	const checkout = gitWorktree(exec, dir);
	return checkout ? asShared(store, checkout) : void 0;
}
/**
* Which checkout a registering session owns and which it only shares. An existing owned worktree is
* kept. Otherwise the cwd's checkout is the session's own — unless another unit's record owns it, or
* this unit already records it as shared (a `--cwd` spawn): then it is a shared reference, and the
* session owns none, so its close can never remove another unit's worktree or release its lease.
*/
function checkoutFor(store, exec, id, existing) {
	const kept = existing?.sharedWorktree ? { sharedWorktree: existing.sharedWorktree } : {};
	if (existing?.worktree) return {
		worktree: keptWorktree(existing.worktree, exec),
		...kept
	};
	const here = gitWorktree(exec);
	if (!here) return {
		worktree: null,
		...kept
	};
	if (existing?.sharedWorktree || ownerOf(store, here.root, id)) return {
		worktree: null,
		sharedWorktree: asShared(store, here, id)
	};
	return { worktree: here };
}
function primaryRootHere(exec) {
	try {
		return resolvePrimaryRoot(exec);
	} catch {
		return;
	}
}
/** Keep an existing record's worktree — it may carry spawn's lease — but fill in the primary root a
* record written before register recorded one lacks, when it is still the same checkout. */
function keptWorktree(existing, exec) {
	if (!existing || existing.primaryRoot !== void 0) return existing;
	const here = gitWorktree(exec);
	if (here?.root !== existing.root || here.primaryRoot === void 0) return existing;
	return {
		...existing,
		primaryRoot: here.primaryRoot
	};
}
/** Pick the one live record a handle names. A standing record wins over the rest — an owner report
* must land in the durable standing inbox, not a dying session's. Otherwise two or more matches are
* ambiguous (two same-named repos give their service endpoints the same handle), and silently taking
* the first could deliver to the wrong one, so fail loud naming the ids, as `resolveOwnerMailbox` does. */
function pickLive(ref, live) {
	const standing = live.find((a) => a.kind === "standing");
	if (standing) return standing;
	if (live.length > 1) throw new Error(`"${ref}" names ${live.length} units — pass an id (${live.map((a) => a.id).join(", ")})`);
	return live[0];
}
/** Split a handle's matches into live and exited. An exited unit's pane is gone and its inbox has
* no reader, so a *name* must never resolve to one — a handle is reusable across units, and the
* dead holders of it outnumber the live one over time. Standing records never exit. An explicit id
* still resolves either way: naming a unit outright is a deliberate choice, unlike reaching for a
* handle and silently landing on a corpse. */
function matchHandle(agents, handle) {
	const matched = agents.filter((a) => a.handle === handle);
	return {
		live: matched.filter((a) => a.status !== "exited"),
		exited: matched.filter((a) => a.status === "exited")
	};
}
/** Fail loudly when a handle names only the dead — never fall through to a corpse. */
function unaddressable(ref, exited, tried) {
	if (exited.length > 0) {
		const dead = exited.map((a) => `${a.id.slice(0, 6)}${a.pane ? ` (${a.pane.id})` : ""}`).join(", ");
		return /* @__PURE__ */ new Error(`"${ref}" matches only exited unit(s) — ${dead} — which have no reader. Address a live unit ('cyberlegion unit who'), or run 'cyberlegion unit register --standing --handle ${ref}' for a durable inbox.`);
	}
	return /* @__PURE__ */ new Error(`no agent addressable as "${ref}" (tried ${tried})`);
}
/** Resolve a handle to its standing owner record's id — never falls back to a live session agent
* sharing that handle, so `--owner` can never be pointed at a session's inbox by mistake. */
function resolveStandingOwner(store, handle) {
	const match = listAgents(store).find((a) => a.handle === handle && a.kind === "standing");
	if (!match) throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`);
	return match.id;
}
/**
* Resolve an `--owner` mailbox reference: a standing owner by handle, or a service endpoint by id or
* by its handle when exactly one carries it. Never a session's own inbox.
*/
function resolveOwnerMailbox(store, ref) {
	const byId = loadAgent(store, ref);
	if (byId?.kind === "service" || byId?.kind === "standing") return byId.id;
	const agents = listAgents(store);
	if (agents.some((a) => a.handle === ref && a.kind === "standing")) return resolveStandingOwner(store, ref);
	const services = agents.filter((a) => a.handle === ref && a.kind === "service");
	if (services.length === 1) return services[0].id;
	if (services.length > 1) throw new Error(`"${ref}" names ${services.length} service endpoints — pass an endpoint id (${services.map((a) => a.id).join(", ")})`);
	return resolveStandingOwner(store, ref);
}
/** Resolve the unit whose mailbox `mail inbox --unit` reads, by id or handle. Unlike a recipient, an
* exited unit resolves: the caller is deciding about that unit (a sweep asking whether a dead unit left
* unread mail), not writing to it. A live holder of the handle wins; several exited holders and no live
* one fail rather than picking one. */
function resolveUnitMailbox(store, ref) {
	const byId = loadAgent(store, ref);
	if (byId) return byId;
	const { live, exited } = matchHandle(listAgents(store), ref);
	const byHandle = pickLive(ref, live);
	if (byHandle) return byHandle;
	if (exited.length > 1) throw new Error(`"${ref}" names ${exited.length} exited units — pass an id (${exited.map((a) => a.id).join(", ")})`);
	if (exited[0]) return exited[0];
	throw new Error(`no unit addressable as "${ref}" (tried id and handle)`);
}
/**
* Bind the caller's own unit as a standing owner's presence — the live unit standing in for a
* durable record that has no session of its own. Order matters: resolve the standing record first
* (an unknown handle throws via `resolveStandingOwner` — fail-loud, never auto-mints), THEN gate on
* spawn capability, THEN resolve the caller's own id — so an unknown handle or a caller with no
* multiplexer never touches the pointer. Last claim wins: a plain overwrite, no merge.
*/
function claimPresence(ctx, handle) {
	const standingId = resolveStandingOwner(ctx.store, handle);
	if (!loadAgent(ctx.store, standingId)) throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`);
	if (probeMultiplexer(ctx.exec ?? realExec, normalizeMuxEnv(ctx.env ?? process.env)).mux === "none") throw new Error("claiming a presence needs a multiplexer to open panes");
	const selfId = resolveSelfId(ctx);
	if (!selfId) throw new Error("no identity in this session — run `cyberlegion unit register` first");
	return ctx.store.withLock(`presence:${standingId}`, () => {
		const rec = loadAgent(ctx.store, standingId);
		if (!rec) throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`);
		rec.presence = selfId;
		saveAgent(ctx.store, rec);
		return rec;
	});
}
/**
* Unbind a standing owner's presence. The unknown-handle throw (via `resolveStandingOwner`) wins
* over this call's own tolerance: `--clear` is forgiving about *nothing being bound* (a no-op, never
* an error), never about *the owner not existing* — a typo'd handle fails loudly instead of silently
* reporting a clear it never performed.
*/
function clearPresence(ctx, handle) {
	const standingId = resolveStandingOwner(ctx.store, handle);
	if (!loadAgent(ctx.store, standingId)) throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`);
	return ctx.store.withLock(`presence:${standingId}`, () => {
		const rec = loadAgent(ctx.store, standingId);
		if (!rec) throw new Error(`no standing owner "${handle}" — run 'cyberlegion unit register --standing --handle ${handle}'`);
		if (rec.presence !== void 0) {
			rec.presence = void 0;
			saveAgent(ctx.store, rec);
		}
		return rec;
	});
}
/**
* The live-only presence rule, keyed off a standing record the caller ALREADY HOLDS — the pointer
* records a unit id, and that unit can exit while the standing record it stands in for never does,
* so a presence whose unit is missing or `status: exited` reads as no presence bound, exactly as if
* none were ever claimed. Nothing here self-heals the stale pointer; it stays inert until re-claimed
* via `claimPresence`.
*
* Separate from `resolvePresence` because this one is INCAPABLE of throwing: the delivery doorbell
* must never fail a send that already landed durably, so it cannot resolve the presence through a
* handle-resolving path that throws when the standing record races away underneath it (a concurrent
* `unit close`/`decommission` between loading the recipient and reading its presence). It is also
* strictly cheaper — no O(n) registry scan to re-find a record the caller is holding.
*/
function presenceOf(store, rec) {
	if (!rec.presence) return void 0;
	const presenceUnit = loadAgent(store, rec.presence);
	if (!presenceUnit || presenceUnit.status === "exited") return void 0;
	return presenceUnit;
}
/**
* Resolve a standing owner's presence by handle, live-only (`presenceOf`). The handle-keyed front
* door for the CLI read path: it keeps the fail-loud unknown-handle throw (via `resolveStandingOwner`)
* so `unit claim <handle> --show` on a typo'd handle errors rather than reporting a definitive `none`
* for an owner that does not exist.
*/
function resolvePresence(store, handle) {
	const rec = loadAgent(store, resolveStandingOwner(store, handle));
	if (!rec) return void 0;
	return presenceOf(store, rec);
}
/** Resolve a recipient argument (id or handle) to an agent id. A handle resolves to live units
* only — mail addressed to an exited unit lands in an inbox nobody reads. */
function resolveRecipient(store, to) {
	if (loadAgent(store, to)) return to;
	const { live, exited } = matchHandle(listAgents(store), to);
	const match = pickLive(to, live);
	if (!match) throw unaddressable(to, exited, "id and handle");
	return match.id;
}
/**
* Resolve a unit reference by id, handle, or its worktree branch (the unit↔CR join key: an
* `AgentRecord.worktree.branch` equals the SDD `<cr-ref>` it maps to, when spawned for one). Used
* by verbs that address "the unit working on CR X" as well as "the unit named X".
*/
function resolveAgent(store, ref) {
	const byId = loadAgent(store, ref);
	if (byId) return byId;
	const agents = listAgents(store);
	const { live, exited } = matchHandle(agents, ref);
	const byHandle = pickLive(ref, live);
	if (byHandle) return byHandle;
	const byBranchAll = agents.filter((a) => a.worktree?.branch === ref);
	const byBranch = byBranchAll.find((a) => a.status !== "exited");
	if (byBranch) return byBranch;
	throw unaddressable(ref, [...exited, ...byBranchAll.filter((a) => a.status === "exited")].filter((a, i, all) => all.findIndex((b) => b.id === a.id) === i), "id, handle, and worktree branch/CR");
}
function repoNameOf(rec) {
	return basename(rec.worktree?.primaryRoot ?? rec.cwd);
}
/**
* Resolve the one live unit a selector matches, or throw. Never picks among several: an ambiguous
* selector fails listing every candidate, so the caller narrows it or falls back to an id. An exited
* unit is never a candidate — it has no session to act on.
*/
function selectAgent(store, selector) {
	const { repo, branch } = selector;
	if (repo === void 0 && branch === void 0) throw new Error("a ref, --repo, or --branch is required");
	const named = [...repo !== void 0 ? [`--repo "${repo}"`] : [], ...branch !== void 0 ? [`--branch "${branch}"`] : []].join(" ");
	const matches = listAgents(store).filter((a) => a.status !== "exited" && (branch === void 0 || a.worktree?.branch === branch) && (repo === void 0 || repoNameOf(a) === repo));
	const [only] = matches;
	if (!only) throw new Error(`no live unit matches ${named}`);
	if (matches.length > 1) {
		const list = matches.map((a) => `${a.id} (${a.handle}${a.worktree?.branch ? `, ${a.worktree.branch}` : ""}, ${repoNameOf(a)})`).join(", ");
		throw new Error(`${named} matches ${matches.length} units — ${list} — address one by its id`);
	}
	return only;
}
function bumpLastSeen(ctx, id) {
	const rec = loadAgent(ctx.store, id);
	if (!rec) return;
	rec.lastSeen = nowIso(ctx);
	saveAgent(ctx.store, rec);
}
/**
* Refresh this session's own last-seen if it is registered — best-effort, never throws. In a herdr
* pane whose calling pane herdr reported, it also heals the record's pane to the id and terminal
* herdr gave, so a unit whose pane moved fixes its own record on its next turn (#272). It records the
* harness conversation the caller is in, and a unit found by that conversation from a pane it does not
* hold — a session a device shutdown and resume put in a new pane or terminal — takes this pane and is
* active again (#284).
*/
function touch(ctx, opts = {}) {
	const { id, cur, conversation, byConversation } = resolveSelf(ctx, opts);
	if (!id) return;
	bumpLastSeen(ctx, id);
	const rec = loadAgent(ctx.store, id);
	if (!rec || isSessionIndependent(rec)) return;
	if (conversation && rec.conversation !== conversation) {
		rec.conversation = conversation;
		saveAgent(ctx.store, rec);
	}
	if (byConversation && cur) {
		rebindToCaller(ctx, rec);
		return;
	}
	recordServer(ctx, rec, cur);
	if (cur?.mux !== "herdr" || !cur.terminal) return;
	if (rec?.pane?.mux !== "herdr") return;
	if (rec.pane.terminal !== cur.terminal) {
		rec.pane = {
			...rec.pane,
			terminal: cur.terminal
		};
		saveAgent(ctx.store, rec);
	}
	followMove(ctx, rec, cur.pane);
}
/** Name the server on the caller's own pane record when it names none (a record written before
* `server` existed), so a unit that takes a turn becomes placeable by `--same-server` (#241). */
function recordServer(ctx, rec, cur) {
	const pane = rec.pane;
	if (!pane || pane.server || !cur || pane.mux !== cur.mux || pane.id !== cur.pane) return;
	const scope = muxScope(ctx.exec ?? realExec, ctx.env ?? process.env, pane.mux, pane.id);
	if (!scope.server) return;
	rec.pane = {
		...pane,
		...scope
	};
	saveAgent(ctx.store, rec);
}
/** Point a unit found by its conversation at the calling pane, the way `register` would. */
function rebindToCaller(ctx, rec) {
	const env = ctx.env ?? process.env;
	const exec = ctx.exec ?? realExec;
	const cur = selfPane(storablePane(env), exec);
	if (!cur) return;
	const oldPane = rec.pane?.id;
	rec.pane = paneLocator(cur, exec, env);
	rec.status = "active";
	saveAgent(ctx.store, rec);
	if (oldPane && oldPane !== cur.pane && ctx.store.resolvePaneId(oldPane) === rec.id) ctx.store.removePaneIndex(oldPane);
	ctx.store.putPaneIndex(cur.pane, rec.id);
}
const STALE_MS = 9e5;
/** Standing and service records have no session of their own, so nothing about a pane or a timer
* can declare them dead. */
function isSessionIndependent(rec) {
	return rec.kind === "standing" || rec.kind === "service";
}
/** Whether `prune`/`reconcile` may judge this record by its pane or its last-seen. A standing or
* service record has no session to judge; a stopped unit's session was ended on purpose, so neither
* a missing pane nor an old last-seen says anything about it — and flipping it to `exited` would make
* its handle unaddressable, stranding the mail its id still receives. */
function isPrunable(rec) {
	return !isSessionIndependent(rec) && rec.status !== "exited" && rec.status !== "stopped";
}
/**
* Whether a unit's session is still there, as far as its backend can tell. "Cannot rule out alive"
* must never become grounds to replace an owner — the same fail-closed policy `store/lock.ts` takes
* on an ambiguous holder — so a session reads as gone only on positive evidence: its multiplexer
* answered with a pane list and the pane is not in it. A record with no pane cannot be probed, and a
* backend the caller cannot reach (a different server, no client, a failed query) answers with
* nothing; both read as live. `paneExists` is not used here because it collapses "unreachable" into
* "gone". An exited record is never live.
*/
function sessionLive(ctx, rec) {
	if (rec.status === "exited" || rec.status === "stopped") return false;
	if (!rec.pane) return true;
	const exec = ctx.exec ?? realExec;
	if (rec.pane.mux === "herdr" && rec.pane.terminal) return locateTerminal(exec, rec.pane.terminal) !== "gone";
	const panes = PANE_ADAPTERS[rec.pane.mux].listPanes(exec);
	if (panes.length === 0) return true;
	const id = rec.pane.id;
	return panes.some((p) => p.id === id);
}
/** The per-mux session adapters `prune` consults for pane liveness — each answers with its own
* backend primitive so a herdr pane is never probed with a tmux query, and vice versa. */
const PANE_ADAPTERS = {
	tmux: tmuxMuxAdapter,
	herdr: herdrMuxAdapter
};
/** Map a backend-reported agent string to a known harness — the same pane-command rules as
* `detectHarness`; anything else is unclassifiable. */
function harnessFromAgent(agent, grok) {
	return fromPaneCommand(agent, grok);
}
/**
* Adopt half of reconcile-against-mux: mint a record for each live pane with a detectable harness
* and no matching record — bind pane→id, handle from the pane's reported cwd basename (sanitized;
* `id.slice(0, 6)` when the backend reports no cwd), status active, lastSeen now. A pane is bound —
* and never adopted — when its pane index resolves to an existing record or any record (any status,
* exited included) bears it; resurrecting an exited record is the in-pane session's own `register`
* via the pane pointer, never reconcile's. tmux panes carry no harness signal, so only herdr panes
* are adoptable today.
*/
function adopt(ctx, panes) {
	const agents = listAgents(ctx.store);
	const adopted = [];
	let cursorAlias = false;
	const grok = grokExecutableResolves(ctx);
	for (const pane of panes) {
		if (pane.mux !== "tmux" && pane.mux !== "herdr") continue;
		const detected = harnessFromAgent(pane.harnessAlias ?? pane.harness, grok);
		if (!detected) continue;
		const { harness } = detected;
		const boundId = ctx.store.resolvePaneId(pane.id);
		if (boundId && loadAgent(ctx.store, boundId)) continue;
		if (agents.some((a) => a.pane?.mux === pane.mux && a.pane.id === pane.id)) continue;
		cursorAlias ||= detected.cursorAlias;
		const id = randomId();
		const ts = nowIso(ctx);
		const rec = {
			id,
			handle: pane.cwd ? sanitizePane(basename(pane.cwd)) : id.slice(0, 6),
			harness,
			cwd: pane.cwd ?? "",
			pane: {
				mux: pane.mux,
				id: pane.id
			},
			status: "active",
			createdAt: ts,
			lastSeen: ts
		};
		saveAgent(ctx.store, rec);
		ctx.store.putPaneIndex(pane.id, id);
		adopted.push(rec);
	}
	return {
		recs: adopted,
		cursorAlias
	};
}
/**
* Cull dead records against the current mux's live pane set (the mux the caller is actually inside,
* per `currentPane`) — mux-scoped: it never declares the *other* mux's records dead, since it can't
* enumerate them. Standing records are exempt; a `pane: null` record can't be pane-culled by
* enumeration (left to `prune`'s staleness timer). Outside any multiplexer pane there is nothing to
* enumerate, so it culls nothing. With `adopt` set (the `who --reconcile` path — `prune` stays
* cull-only), the same live set also feeds adoption of unbound harness-bearing panes.
*/
function reconcile(ctx, opts) {
	const exec = ctx.exec ?? realExec;
	const cur = storablePane(ctx.env ?? process.env);
	if (!cur) return [];
	const panes = PANE_ADAPTERS[cur.mux].listPanes(exec);
	if (panes.length === 0) return [];
	const live = new Set(panes.map((p) => p.id));
	const changed = [];
	const cache = {};
	for (const rec of listAgents(ctx.store)) {
		if (!isPrunable(rec)) continue;
		if (!rec.pane) continue;
		if (rec.pane.mux !== cur.mux) continue;
		if ((rec.pane.mux === "herdr" && rec.pane.terminal ? terminalGone(ctx, rec, rec.pane.terminal, cache) : !live.has(rec.pane.id)) && !opts?.busy?.(rec)) {
			rec.status = "exited";
			saveAgent(ctx.store, rec);
			changed.push(rec);
		}
	}
	if (opts?.adopt) {
		const { recs, cursorAlias } = adopt(ctx, panes);
		changed.push(...recs);
		if (cursorAlias) opts.onDeprecatedCursor?.();
	}
	return changed;
}
/**
* Whether a record's pane is positively gone: its existence probe fails AND its mux answers with a
* pane list that does not hold it. `paneExists` alone collapses "unreachable" into "gone", so a mux
* that answers no list at all (server down, a failed query) leaves the pane undecided — never gone.
* The list is read at most once per mux per call.
*/
function paneGone(exec, pane, lists) {
	const adapter = PANE_ADAPTERS[pane.mux];
	if (adapter.paneExists(exec, { id: pane.id })) return false;
	let panes = lists.get(pane.mux);
	if (!panes) {
		panes = adapter.listPanes(exec);
		lists.set(pane.mux, panes);
	}
	return panes.length > 0 && !panes.some((p) => p.id === pane.id);
}
/**
* Whether a herdr record that carries its terminal id is positively gone: herdr listed its panes and
* that terminal is not among them. A live terminal under a new pane id is a moved pane, so the record
* follows it instead (#272). A pane id that herdr now gives another terminal does not keep the record
* alive, since herdr ids recur. No list at all decides nothing.
*/
function terminalGone(ctx, rec, terminal, cache) {
	const at = locateTerminal(ctx.exec ?? realExec, terminal, cache);
	if (at === "gone") return true;
	if (at) followMove(ctx, rec, at.id);
	return false;
}
/**
* Whether prune would judge this record's session gone, without changing anything: a pane-bound record
* by its pane (a herdr record by its terminal id, so a moved pane is live), a pane-less one by the
* staleness timer. Unlike prune, a moved herdr pane is not followed, since following writes the record.
* Only for a record prune may judge (`isPrunable`); any other reads as not gone.
*/
function sessionGone(ctx, rec, probe = {}) {
	if (!isPrunable(rec)) return false;
	const exec = ctx.exec ?? realExec;
	if (!rec.pane) return (ctx.now?.() ?? Date.now()) - new Date(rec.lastSeen).getTime() > STALE_MS;
	if (rec.pane.mux === "herdr" && rec.pane.terminal) {
		probe.terminals ??= {};
		return locateTerminal(exec, rec.pane.terminal, probe.terminals) === "gone";
	}
	probe.lists ??= /* @__PURE__ */ new Map();
	return paneGone(exec, rec.pane, probe.lists);
}
/**
* Mark agents whose session is gone as exited, then delete every exited unit with nothing left to
* work from. Reconcile-culls against the current mux's live set first, then judges each remaining
* record (covers the other mux and sessions outside any multiplexer pane): a pane-bound record by its
* pane alone — a live or unprobeable pane keeps it whatever its last-seen — and a pane-less record by
* the staleness timer, its only signal. An exited unit whose own linked worktree is still on disk is
* kept, since `unit close` owns removing that worktree. So is an exited unit that is the last record
* pointing at a linked worktree it shares, while that worktree is on disk and its work has not landed
* (`options.landed`): deleting it would leave that work with nothing pointing at it. Every other
* exited unit is deleted with `deleteExited`.
*/
function prune(ctx, options = {}) {
	const exec = ctx.exec ?? realExec;
	const now = ctx.now?.() ?? Date.now();
	const marked = reconcile(ctx, options.busy ? { busy: options.busy } : void 0);
	const lists = /* @__PURE__ */ new Map();
	const cache = {};
	for (const rec of listAgents(ctx.store)) {
		if (!isPrunable(rec)) continue;
		if ((!rec.pane ? now - new Date(rec.lastSeen).getTime() > 9e5 : rec.pane.mux === "herdr" && rec.pane.terminal ? terminalGone(ctx, rec, rec.pane.terminal, cache) : paneGone(exec, rec.pane, lists)) && !options.busy?.(rec)) {
			rec.status = "exited";
			saveAgent(ctx.store, rec);
			marked.push(rec);
		}
	}
	const deleted = deleteExited(ctx, options.landed ?? (() => false));
	const gone = new Set(deleted.map((r) => r.id));
	return [...marked.filter((r) => !gone.has(r.id)).map((r) => ({
		...r,
		pruned: "exited"
	})), ...deleted.map((r) => ({
		...r,
		pruned: "deleted"
	}))];
}
/** Whether `checkout` is a linked worktree still on disk — something a record can point at. The
* primary checkout always exists, but nothing removes it, so no record has to stay to point at it. */
function linkedOnDisk(checkout) {
	return checkout?.root != null && existsSync(checkout.root) && !isPrimaryCheckout(checkout.root, checkout.primaryRoot);
}
/** Whether another record in the store still points at the worktree at `root`, owned or shared. */
function pointedAtByOther(store, root, self) {
	const at = resolve(root);
	return listAgents(store).some((a) => a.id !== self && (a.worktree?.root != null && resolve(a.worktree.root) === at || a.sharedWorktree?.root != null && resolve(a.sharedWorktree.root) === at));
}
/**
* Whether deleting this exited record would orphan a worktree on disk. Its own linked worktree is kept
* for `unit close` to remove. A worktree it only shares is kept while this record is the last one
* pointing at it and its work has not landed — the owner's record is gone, so nothing else would
* lead to that work.
*/
function keepsWorktree(store, rec, landed) {
	if (linkedOnDisk(rec.worktree)) return true;
	const shared = rec.sharedWorktree;
	return linkedOnDisk(shared) && !pointedAtByOther(store, shared.root, rec.id) && !landed(shared.root);
}
/** Whether a worktree root is its repository's primary checkout — the one test `unit close` and
* `unit prune` share for "a seat on the main checkout, which nothing removes". */
function isPrimaryCheckout(worktreeRoot, primaryRoot) {
	return worktreeRoot != null && primaryRoot != null && resolve(worktreeRoot) === resolve(primaryRoot);
}
/**
* Delete every exited unit that leaves no work on disk (`keepsWorktree`): its record, brief, mailbox, and the pane
* pointer that still names it. Nothing revives an exited unit (`unit restart` takes only a running or
* stopped one), so these records are read by nobody. A pane pointer is dropped only when it still
* resolves to the deleted unit, since a multiplexer may have handed the pane id to another unit
* since. A worktree that is gone from disk may still be registered with git, and the record is the
* last place that names its repository, so that registration is cleared first, best-effort, as
* `unit close` does. No pane is torn down: an exited unit's pane is already gone or belongs to
* someone else.
*/
function deleteExited(ctx, landed) {
	const deleted = [];
	for (const rec of listAgents(ctx.store)) {
		if (rec.status !== "exited" || isSessionIndependent(rec) || keepsWorktree(ctx.store, rec, landed)) continue;
		reapExited(ctx, rec);
		deleted.push(rec);
	}
	return deleted;
}
/** Delete one exited unit's record, brief, mailbox, and the pane pointer that still names it. */
function reapExited(ctx, rec) {
	const exec = ctx.exec ?? realExec;
	const primaryRoot = rec.worktree?.primaryRoot;
	if (primaryRoot && existsSync(primaryRoot)) exec("git", [
		"-C",
		primaryRoot,
		"worktree",
		"prune"
	]);
	const pane = rec.pane?.id ?? ctx.store.findPaneByAgentId(rec.id);
	if (pane && ctx.store.resolvePaneId(pane) === rec.id) ctx.store.removePaneIndex(pane);
	ctx.store.removeAgent(rec.id);
	ctx.store.removeAgentData(rec.id);
	ctx.store.removeMailbox(rec.id);
}
/**
* Release the worktree lease of every exited unit whose leased worktree has landed, and delete the
* unit, as `unit close` would — the worktree stays on disk for the library's next `acquire` to
* recycle. `prune` keeps an exited unit whose own linked worktree is on disk, since only `unit close`
* frees it; without this pass a lease held by a unit that exited without a close is never freed.
*
* A unit qualifies only when it is exited (never active or stopped), holds a lease on its own linked
* worktree still on disk, no other record points at that worktree, and the work there has landed
* (`landed`: clean, and the branch reachable from the default branch). Anything else keeps its lease.
* The release runs before the reap, so a release that throws leaves the record for a retry. A release
* that finds the lock no longer carries this lease still deletes the record: the worktree is clean
* and landed, so nothing is orphaned.
*/
async function releaseExitedLeases(ctx, options) {
	const exec = ctx.exec ?? realExec;
	const released = [];
	for (const rec of listAgents(ctx.store)) {
		if (rec.status !== "exited" || isSessionIndependent(rec) || options.busy?.(rec)) continue;
		const own = rec.worktree;
		const lease = own?.lease;
		if (!lease || !linkedOnDisk(own)) continue;
		if (pointedAtByOther(ctx.store, own.root, rec.id) || !options.landed(own.root)) continue;
		const result = await libraryLeases.release({
			worktree: own.root,
			...lease
		}, { exec: asyncExec(exec) });
		reapExited(ctx, rec);
		released.push({
			...rec,
			pruned: "deleted",
			lease: result.released ? "released" : "lost"
		});
	}
	return released;
}
// src/store/process-liveness.ts
/**
* Probe whether `pid` is alive using `process.kill(pid, 0)` — the POSIX "does this process exist"
* idiom; it sends no signal, it only tests deliverability. `ESRCH` (no such process) is the only
* errno that means "definitely dead". Every other errno — `EPERM` above all, common under sandboxes
* and containers where a genuinely live process can be unsignalable by this one, or any process
* owned by a different uid — reads as `'unknown'`, never `'dead'`: collapsing `EPERM` into "dead" is
* exactly the defect this three-state return exists to make structurally impossible to reintroduce
* at a new call site. Same-pid is trivially `'alive'` (a process checking its own prior identity,
* e.g. after a crash-and-restart that reused nothing).
*/
function probeProcess(pid) {
	if (pid === process.pid) return "alive";
	try {
		process.kill(pid, 0);
		return "alive";
	} catch (err) {
		return err.code === "ESRCH" ? "dead" : "unknown";
	}
}
// src/activity.ts
const ACTIVITIES = /* @__PURE__ */ new Set([
	"working",
	"idle",
	"blocked",
	"done",
	"unknown"
]);
/** Claude Code's own `status` word for a session, as an activity. */
const CLAUDE_STATUS = {
	busy: "working",
	waiting: "blocked",
	idle: "idle"
};
/**
* Read every activity source the given units can be answered from:
*
* - **Claude Code's session files** (`$CLAUDE_CONFIG_DIR/sessions/<pid>.json`, else
*   `~/.claude/sessions`): its own `status` (`busy`, `waiting`, `idle`), matched to a unit by the
*   conversation the unit records. Needs no multiplexer. A file counts only while its process is
*   the one that wrote it: same pid namespace, the pid alive, and the process start time the file
*   records equal to the pid's own, since files outlive their sessions and pids are reused.
* - **herdr's per-pane agent status** (`herdr pane list`), which herdr keeps for every harness it
*   integrates with, Codex and Cursor included. Matched by the unit's terminal id, so a moved pane
*   still answers, else by pane id.
* - **A multiplexer feed through cyber-mux** (`LivePane.agentStatus`), for any other multiplexer a
*   unit's pane is on. tmux has no feed, so a tmux pane reports nothing.
*
* A multiplexer is asked only when one of the units has a pane on it.
*/
function readActivity(ctx, units) {
	const exec = ctx.exec ?? realExec;
	const env = ctx.env ?? process.env;
	const muxes = new Set(units.map((u) => u.pane?.mux).filter((m) => m !== void 0));
	const herdrTerminals = /* @__PURE__ */ new Map();
	const herdrByPane = /* @__PURE__ */ new Map();
	if (muxes.has("herdr")) for (const p of herdrPanes(exec)) {
		const activity = asActivity(p.agentStatus);
		if (!activity) continue;
		herdrTerminals.set(p.terminal, activity);
		herdrByPane.set(p.pane, activity);
	}
	const panes = /* @__PURE__ */ new Map();
	if (muxes.has("tmux")) for (const p of tmuxMuxAdapter.listPanes(exec)) {
		const activity = asActivity(p.agentStatus);
		if (activity) panes.set(`tmux:${p.id}`, activity);
	}
	return {
		claude: claudeSessions(env),
		herdrTerminals,
		herdrPanes: herdrByPane,
		panes
	};
}
/**
* One unit's activity. The harness's own word comes first: a Claude Code session file for the unit's
* conversation. Then the multiplexer's feed for the unit's pane. `unknown` when neither reports it.
*/
function activityOf(unit, read) {
	const own = unit.conversation ? read.claude.get(unit.conversation) : void 0;
	if (own) return own;
	const pane = unit.pane;
	if (!pane) return "unknown";
	if (pane.mux === "herdr") return (pane.terminal ? read.herdrTerminals.get(pane.terminal) : read.herdrPanes.get(pane.id)) ?? "unknown";
	return read.panes.get(`${pane.mux}:${pane.id}`) ?? "unknown";
}
function asActivity(value) {
	return value && ACTIVITIES.has(value) ? value : void 0;
}
/** The live Claude Code sessions' activity by conversation; the newest status wins a tie. */
function claudeSessions(env) {
	const dir = join(env.CLAUDE_CONFIG_DIR || join(env.HOME || homedir(), ".claude"), "sessions");
	let files;
	try {
		files = readdirSync(dir).filter((f) => f.endsWith(".json"));
	} catch {
		return /* @__PURE__ */ new Map();
	}
	const ns = ownPidNamespace();
	const newest = /* @__PURE__ */ new Map();
	for (const file of files) {
		const s = readJson$1(join(dir, file));
		if (!s || typeof s.sessionId !== "string" || typeof s.pid !== "number" || typeof s.status !== "string") continue;
		if (ns && typeof s.pidDomain === "string" && !s.pidDomain.endsWith(ns)) continue;
		if (!sameProcess(s.pid, s.procStart)) continue;
		const activity = CLAUDE_STATUS[s.status] ?? "unknown";
		const at = typeof s.statusUpdatedAt === "number" ? s.statusUpdatedAt : 0;
		const seen = newest.get(s.sessionId);
		if (!seen || at > seen.at) newest.set(s.sessionId, {
			activity,
			at
		});
	}
	return new Map([...newest].map(([id, { activity }]) => [id, activity]));
}
function readJson$1(path) {
	try {
		const value = JSON.parse(readFileSync(path, "utf8"));
		return value && typeof value === "object" ? value : void 0;
	} catch {
		return;
	}
}
/** This process's pid namespace (`pid:[<inode>]`), the scope a recorded pid means anything in.
* Undefined where /proc does not say. */
function ownPidNamespace() {
	try {
		return readlinkSync("/proc/self/ns/pid");
	} catch {
		return;
	}
}
/**
* Whether `pid` is still the process that recorded `procStart`: alive (or unsignalable, which is not
* proof of death), and, where /proc gives the start time, started when the file says.
*/
function sameProcess(pid, procStart) {
	if (probeProcess(pid) === "dead") return false;
	if (typeof procStart !== "string" && typeof procStart !== "number") return true;
	let stat;
	try {
		stat = readFileSync(`/proc/${pid}/stat`, "utf8");
	} catch {
		return true;
	}
	return stat.slice(stat.lastIndexOf(")") + 2).split(" ")[19] === String(procStart);
}
// src/admin.ts
/**
* Merge one store's registry + mailboxes + briefs into another (skip agent ids already present at
* the destination). Used by `admin migrate` when moving state between an old project-local root
* and the new global hub. Best-effort: it re-files every message into the destination's unread
* set — the source's own read/unread split is not preserved across a migrate.
*/
function migrateStore(from, to) {
	let agents = 0;
	let messages = 0;
	let briefs = 0;
	to.ensureMarker();
	for (const rec of from.listAgents()) {
		if (!to.getAgent(rec.id)) {
			to.putAgent(rec);
			agents++;
		}
		const snap = from.listInbox(rec.id);
		for (const msg of [...snap.unread, ...snap.read]) {
			to.putMessage(rec.id, msg);
			messages++;
		}
		const brief = from.readBrief(rec.id);
		if (brief != null) {
			to.writeBrief(rec.id, brief);
			briefs++;
		}
	}
	return {
		agents,
		messages,
		briefs
	};
}
// src/console/prompt-guard.ts
const CODEX_PLACEHOLDERS = /* @__PURE__ */ new Set([
	"Ask Codex to do anything",
	"Explain this codebase",
	"Summarize recent commits",
	"Implement {feature}",
	"Find and fix a bug in @filename",
	"Write tests for @filename",
	"Improve documentation in @filename",
	"Run /review on my current changes",
	"Use /skills to list available skills"
]);
/**
* Each harness's input box, as probed from live sessions. Claude Code fences its box with rule rows
* and puts a no-break space after the `❯`; Codex opens with `›` and ends at a blank row; cursor-agent
* indents `→` by two columns and its continuation rows by four.
*/
const SHAPES = {
	claude: {
		head: /^❯(?:[  ](.*))?$/,
		indent: "  ",
		ruled: true,
		placeholder: (text) => /^Try ".*"$/.test(text)
	},
	codex: {
		head: /^›(?: (.*))?$/,
		indent: "  ",
		ruled: false,
		placeholder: (text) => CODEX_PLACEHOLDERS.has(text)
	},
	cursor: {
		head: /^ {2}→(?: (.*))?$/,
		indent: "    ",
		ruled: false,
		placeholder: (text) => text === "Plan, search, build anything"
	}
};
/** How many non-blank rows (a footer, status and error lines) may sit below an unfenced input box —
* cursor-agent stacks a two-row footer and then any error under it. */
const MAX_ROWS_BELOW = 6;
const isRule = (row) => /^─{3,}/.test(row);
function readShape(rows, shape) {
	for (let at = rows.length - 1; at >= 0; at--) {
		const head = shape.head.exec(rows[at] ?? "");
		if (!head) continue;
		if (shape.ruled && !isRule(rows[at - 1] ?? "")) continue;
		const lines = [(head[1] ?? "").trimEnd()];
		let next = at + 1;
		while (next < rows.length && (rows[next] ?? "").startsWith(shape.indent) && rows[next]?.trim()) {
			lines.push((rows[next] ?? "").slice(shape.indent.length).trimEnd());
			next++;
		}
		if (shape.ruled) {
			if (!isRule(rows[next] ?? "")) continue;
		} else {
			if ((rows[next] ?? "").trim() !== "" && next < rows.length) continue;
			if (rows.slice(next).filter((r) => r.trim()).length > MAX_ROWS_BELOW) continue;
		}
		const text = lines.join("\n");
		if (text === "" || lines.length === 1 && shape.placeholder(text)) return { kind: "empty" };
		return {
			kind: "draft",
			text,
			rows: lines.length
		};
	}
	return { kind: "unknown" };
}
/** Whether this reader knows `harness`'s input box, so a missing box on screen means it is not drawn yet. */
function knowsPromptOf(harness) {
	return harness !== void 0 && SHAPES[harness] !== void 0;
}
/**
* Read the input box off `screen` — a plain-text scrape of the pane — with the shape of `harness`,
* or, when the harness is not known, with each known shape in turn until one recognizes the box.
*/
function readPrompt(screen, harness) {
	const rows = screen.split("\n");
	const shapes = harness && SHAPES[harness] ? [SHAPES[harness]] : Object.values(SHAPES);
	for (const shape of shapes) {
		const state = readShape(rows, shape);
		if (state.kind !== "unknown") return state;
	}
	return { kind: "unknown" };
}
const DRAFT_POLL_MS = 1e3;
/** Pause between keystroke batches — cursor-agent drops keys that arrive in one burst. */
const KEY_SETTLE_MS = 150;
/** Ctrl-E (end of line) then Ctrl-U (kill to start of line), typed as raw bytes so every backend
* delivers them alike — backends disagree on key names, never on bytes. */
const END_OF_LINE = "";
const KILL_LINE = "";
/**
* Run `send` — anything that types into `target`'s input box — without trampling a human's unsent
* draft there.
*
* - An empty box, or one this reader does not recognize, sends at once, exactly as before.
* - A draft waits, polling the box: once the human sends or clears it, `send` runs untouched.
* - A draft unchanged for `idleMs` (20s) means the human stepped away: the draft is recorded, the
*   box cleared, `send` run, and the draft typed back — never submitted. It is typed back even when
*   `send` throws.
* - A draft that keeps changing past `maxWaitMs` (60s), or an idle draft spanning more than one row,
*   throws without sending. A multi-row draft cannot be typed back exactly: a scrape cannot tell a
*   wrapped row from a newline, and a newline typed back would submit it.
*
* Text `ownText` recognizes is the caller's own, not a draft: it is cleared at once, whatever rows it
* wraps onto, `send` runs, and nothing is typed back.
*
* Text the clear leaves in place was never a draft — an idle placeholder this reader does not know —
* so `send` runs and nothing is typed back.
*/
async function withDraftGuard(adapter, exec, target, send, options = {}) {
	const idleMs = options.idleMs ?? 2e4;
	const maxWaitMs = options.maxWaitMs ?? 6e4;
	const pollMs = options.pollMs ?? DRAFT_POLL_MS;
	const sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const now = options.now ?? Date.now;
	const read = () => {
		try {
			return readPrompt(adapter.read(exec, target).text, options.harness);
		} catch {
			return { kind: "unknown" };
		}
	};
	const isOwn = (s) => s.kind === "draft" && options.ownText?.(s.text) === true;
	let state = read();
	const start = now();
	let changedAt = start;
	while (state.kind === "draft" && !isOwn(state) && now() - changedAt < idleMs) {
		if (now() - start + pollMs > maxWaitMs) throw new Error(`pane ${target.id} holds a draft the user is still editing — gave up after ${maxWaitMs / 1e3}s without typing`);
		await sleep(pollMs);
		const next = read();
		if (next.kind !== "draft" || next.text !== state.text) changedAt = now();
		state = next;
	}
	if (state.kind !== "draft") return send();
	if (isOwn(state)) {
		await clearLine(adapter, exec, target, sleep);
		return send();
	}
	if (state.rows > 1) throw new Error(`pane ${target.id} holds an idle draft spanning ${state.rows} rows, which cannot be typed back exactly — left it untouched`);
	const draft = state.text;
	await clearLine(adapter, exec, target, sleep);
	const after = read();
	if (after.kind === "draft" && after.text === draft) return send();
	try {
		return await send();
	} finally {
		await sleep(KEY_SETTLE_MS);
		adapter.sendText(exec, target, draft);
	}
}
async function clearLine(adapter, exec, target, sleep) {
	adapter.sendText(exec, target, END_OF_LINE);
	await sleep(KEY_SETTLE_MS);
	adapter.sendText(exec, target, KILL_LINE);
	await sleep(KEY_SETTLE_MS);
}
// src/console/ring.ts
const DEFAULT_ATTEMPTS = 10;
const DEFAULT_SETTLE_MS = 400;
/** cyber-mux's `isStaged` matches on the same prefix length. */
const NEEDLE_LEN = 40;
/** How many screen rows carry `message` — the transcript, a queued follow-up, the input box. */
function copiesOn(screen, message) {
	if (!screen) return 0;
	const needle = message.replace(/\s+/g, " ").trim().slice(0, NEEDLE_LEN);
	if (needle === "") return 0;
	return screen.split("\n").filter((row) => row.replace(/\s+/g, " ").includes(needle)).length;
}
/**
* Read `screen` for the ring: whether `message` sits in the input box, and how many copies of it
* are on screen outside the box. With the box read by its harness's shape, copies inside the box are
* left out of the count: a booting harness can take several typed copies as one paste, and those
* copies are staged text, not posted turns. A screen with no input box the reader knows falls back to
* cyber-mux's `isStaged`, and the box's copy is counted with the rest.
*/
function readRing(screen, message, harness) {
	const box = screen ? readPrompt(screen, harness) : { kind: "unknown" };
	if (box.kind === "unknown") return {
		boxKnown: false,
		staged: isStaged(screen, message),
		outside: copiesOn(screen, message)
	};
	const inBox = box.kind === "draft" ? copiesOn(box.text, message) : 0;
	return {
		boxKnown: true,
		staged: inBox > 0,
		outside: copiesOn(screen, message) - inBox
	};
}
/** The ring typed nothing more: the pane shows something its text or Enter would answer. */
var RingRefused = class extends Error {
	reason;
	constructor(reason) {
		super(`nudge refused: ${reason}`);
		this.reason = reason;
	}
};
/**
* Submit `message` to `target` as a taken turn: cyber-mux's `nudge`, with one more way to see that the
* turn was taken.
*
* `nudge` judges the turn by whether the text still sits at the bottom of the screen, and flushes
* with a bare Enter while it does. Some harness screens put a taken turn back in the input box —
* cursor-agent with a rejected login posts the ring to its transcript (or queues it as a follow-up)
* and restores the same text into the box — so `nudge` flushes, and each flush rings again.
*
* So the screen is counted before the ring and after each submit. A swallowed Enter adds one copy of
* the text, the one in the input box. Two or more new copies mean the harness also posted it above
* the box, so the turn was taken and nothing is flushed. Text still at the bottom with only one new
* copy is the swallowed Enter, and is flushed as before.
*
* With `requirePosted`, text gone from the box is not enough on its own: text typed before the harness
* drew its input box, or wiped by a redraw, is gone too, and no turn was taken. The turn then counts
* as taken only when a new copy of the text is on screen — the harness posted it to its transcript or
* queue. Text that is neither staged nor posted is lost: after one more settle for a slow redraw, it
* is typed again. It is opt-in because it needs the posted copy to stay on screen: a busy peer's
* output can scroll earlier copies away, so a ring to it could read as lost and be typed twice.
*
* With `requirePosted` and a harness whose input box this reader knows, nothing is typed until the
* harness has drawn that box, for up to the
* whole retry budget. Keys typed while a harness boots are buffered, and the harness takes them as one
* paste once it draws the box: each Enter becomes a newline, so re-typed copies pile up in the box
* unsent. A box that never shows within the budget is typed into anyway, as before.
*
* Where the input box can be read, copies of the text inside it are not counted as posted: only a
* copy outside the box means the harness took the turn.
*/
async function ringTurn(adapter, exec, target, message, opts = {}) {
	const attempts = opts.attempts ?? DEFAULT_ATTEMPTS;
	const settleMs = opts.settleMs ?? DEFAULT_SETTLE_MS;
	const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	if (!adapter.paneExists(exec, target)) throw new Error(`nudge failed: pane ${target.id} no longer exists — the peer's session is gone, not busy.`);
	let latest = "";
	const read = () => {
		const screen = adapter.read(exec, target).text;
		latest = screen ?? "";
		return screen;
	};
	const reason = () => opts.refuse?.(latest);
	const type = (text) => {
		const why = reason();
		if (why) throw new RingRefused(why);
		adapter.submit(exec, target, text);
	};
	let first = read();
	if (opts.requirePosted && knowsPromptOf(opts.harness)) for (let wait = 0; wait < attempts && !reason() && !readRing(first, message, opts.harness).boxKnown; wait++) {
		await sleep(settleMs);
		first = read();
	}
	const before = readRing(first, message, opts.harness).outside;
	const check = () => {
		const seen = readRing(read(), message, opts.harness);
		const posted = seen.outside >= before + (seen.boxKnown || !seen.staged ? 1 : 2);
		if (seen.staged) return posted ? "taken" : "staged";
		return posted || !opts.requirePosted ? "taken" : "lost";
	};
	type(message);
	await sleep(settleMs);
	let state = check();
	if (state === "taken") return {
		taken: true,
		resubmits: 0
	};
	let lostReads = state === "lost" ? 1 : 0;
	for (let attempt = 1; attempt <= attempts; attempt++) {
		if (state === "staged") type();
		else if (lostReads >= 2) {
			type(message);
			lostReads = 0;
		}
		await sleep(settleMs);
		state = check();
		if (state === "taken") return {
			taken: true,
			resubmits: attempt
		};
		lostReads = state === "lost" ? lostReads + 1 : 0;
	}
	const why = state === "lost" ? "the text vanished without the harness posting it" : `input still staged after ${attempts} re-submit attempts`;
	throw new Error(`nudge failed: peer at pane ${target.id} never took the turn — ${why}`);
}
// src/console/trust.ts
/**
* Each harness's folder-trust prompt, as it draws it, and the keys that accept it. Read from Claude
* Code 2.1.286 and 2.1.358 (which says "repository" instead of "folder" from a worktree or a
* subfolder), Codex 0.153.4 (and its newer "Trust this folder?" wording), and cursor-agent
* 2026.09.26, each opened in a real tmux pane on a folder it did not trust.
*
* Claude Code lists "No, exit" first and focuses it, so a bare Enter quits the harness. Its accept is
* therefore Down, a check that the screen shows its "Yes, I trust this …" option selected, and only then
* Enter. Codex highlights its first option on `1` and confirms on Enter. cursor-agent takes `a`
* directly.
*/
const TRUST_PROMPTS = {
	claude: {
		markers: [
			["Quick safety check", "Yes, I trust this folder"],
			["Trust this folder?", "Yes, I trust this folder"],
			["Trust this repository?", "Yes, I trust this repository"]
		],
		accept: [{
			keys: ["Down"],
			until: /❯\s*Yes, I trust this (?:folder|repository)/
		}, { keys: ["Enter"] }]
	},
	codex: {
		markers: [["Do you trust the contents of this directory?", "Yes, continue"], ["Trust this folder?", "Trust and continue"]],
		accept: [{
			text: "1",
			until: /›\s*1\.\s*(?:Yes, continue|Trust and continue)/
		}, { keys: ["Enter"] }]
	},
	cursor: {
		markers: [["Workspace Trust Required", "Trust this workspace"]],
		accept: [{ text: "a" }]
	}
};
const collapse = (s) => s.replace(/\s+/g, " ");
/** Whether `screen` shows `harness`'s folder-trust prompt. */
function showsTrustPrompt(harness, screen) {
	const shape = TRUST_PROMPTS[harness];
	if (!shape) return false;
	const flat = collapse(screen);
	return shape.markers.some((set) => set.every((phrase) => flat.includes(collapse(phrase))));
}
/** What the pane prints once the harness hands it back to the shell. */
const HARNESS_EXITED = "cyberlegion-harness-exited";
/**
* Typed after the launch command, so a harness that exits for any reason says so on screen; a shell
* prompt has no wording of its own to look for. The empty quotes keep the typed line from matching.
*/
const EXIT_ECHO = "; echo cyberlegion-harness-''exited";
/** A dialog's footer, as Claude Code and Codex draw it under a list of choices. */
const DIALOG_FOOTER = /enter (?:to )?(?:confirm|continue|select)\b.*\besc (?:to )?(?:cancel|back|quit|exit)\b/i;
const TRUST_QUESTION = /\btrust (?:this|the|these)\b[^?]{0,120}\?/i;
const CHOICE = /^[\s│]*(?:[❯›▶>]\s*)?(?:\d\.\s*|\[\w\]\s*)?(?:yes|no|trust|quit|exit)\b/im;
const exited = (screen) => screen.includes(HARNESS_EXITED);
/**
* A dialog no marker knows: a list of choices under a dialog footer, or under a question about trust.
* Read by shape rather than wording, so the next rewording is still not typed into.
*/
function showsUnknownDialog(harness, screen) {
	if (readPrompt(screen, harness).kind === "empty") return false;
	if (screen.split("\n").some((row) => DIALOG_FOOTER.test(row))) return true;
	return TRUST_QUESTION.test(collapse(screen)) && CHOICE.test(screen);
}
/** Whether `screen` is one the first message must not be typed into. */
function blockedScreen(harness, screen) {
	if (exited(screen)) return "exited";
	if (showsTrustPrompt(harness, screen)) return "trust";
	return showsUnknownDialog(harness, screen) ? "unrecognized" : void 0;
}
/** What a person is told about a blocked pane. */
function blockedMessage(block, at) {
	const { harness, folder, pane } = at;
	if (block === "exited") return `${harness} in pane ${pane} exited back to the shell in ${folder}, so spawn sent no first message. A person must read the pane for why, fix that, then remove this unit and spawn again.`;
	return `${harness} in pane ${pane} is showing ${block === "trust" ? "its folder-trust prompt" : "a dialog spawn does not recognize"} in ${folder}, so spawn sent no first message. The unit is registered and its brief written; a person must answer it in that pane, then nudge the unit to its brief.`;
}
/**
* Watch a freshly-opened pane until its harness either shows its folder-trust prompt or settles on a
* screen without one, and answer the prompt by `input.policy`.
*
* "Settled" means the screen has changed from its first read (the shell, still showing the launch
* line while the harness loads) and then read the same `stableReads` times in a row. A harness that
* never draws within the timeout, or a screen that stays blank for `blankReads` reads, is
* `unsettled`: no evidence of a prompt, so the caller rings as it would have before. Only the screen is read; no harness config file is consulted, so what counts is
* what the harness itself decided to show.
*/
async function answerTrustPrompt(adapter, exec, target, input, opts = {}) {
	const pollMs = opts.pollMs ?? 500;
	const timeoutMs = opts.timeoutMs ?? 2e4;
	const stableReads = opts.stableReads ?? 3;
	const blankReads = opts.blankReads ?? 6;
	const keyDelayMs = opts.keyDelayMs ?? 1e3;
	const attempts = opts.attempts ?? 5;
	const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const read = () => {
		try {
			return adapter.read(exec, target).text ?? "";
		} catch {
			return "";
		}
	};
	const shown = (screen) => showsTrustPrompt(input.harness, screen);
	const blocked = (state) => ({
		state,
		message: blockedMessage(state, input)
	});
	const unknown = (screen) => blockedScreen(input.harness, screen) === "unrecognized";
	const first = read();
	if (exited(first)) return blocked("exited");
	let seen = shown(first);
	let previous = first;
	let changed = false;
	let same = 1;
	for (let waited = 0; !seen && waited < timeoutMs; waited += pollMs) {
		await sleep(pollMs);
		const screen = read();
		if (exited(screen)) return blocked("exited");
		if (shown(screen)) {
			seen = true;
			break;
		}
		if (screen !== first) changed = true;
		same = screen === previous ? same + 1 : 1;
		previous = screen;
		if (same >= stableReads && unknown(screen)) return blocked("unrecognized");
		if (changed && same >= stableReads) return { state: "none" };
		if (!changed && first.trim() === "" && same >= blankReads) return { state: "unsettled" };
	}
	if (!seen) return unknown(previous) ? blocked("unrecognized") : { state: "unsettled" };
	const where = `${input.harness} in pane ${input.pane} is asking whether to trust ${input.folder}`;
	if (input.policy === "ask") return {
		state: "needs-human",
		message: `${where}. unit spawn does not trust a folder it did not create, so a person must answer that prompt. The unit is registered and its brief written; once the prompt is answered, nudge the unit to its brief.`
	};
	const shape = TRUST_PROMPTS[input.harness];
	if (!shape) return { state: "unsettled" };
	await sleep(keyDelayMs);
	for (const move of shape.accept) {
		let done = move.until ? move.until.test(read()) : false;
		for (let attempt = 0; !done && attempt < attempts; attempt++) {
			if (move.keys) adapter.sendKeys(exec, target, move.keys);
			if (move.text) adapter.sendText(exec, target, move.text);
			await sleep(pollMs);
			done = move.until ? move.until.test(read()) : true;
		}
		if (!done) return exited(read()) ? blocked("exited") : stuck(where);
	}
	for (let attempt = 0; attempt < attempts; attempt++) {
		const screen = read();
		if (exited(screen)) return blocked("exited");
		if (!shown(screen)) return { state: "accepted" };
		await sleep(pollMs);
	}
	return stuck(where);
}
function stuck(where) {
	return {
		state: "stuck",
		message: `${where}, and the prompt is still showing after spawn sent the keys that accept it. A person must answer it.`
	};
}
// src/console/doorbell.ts
/** The doorbell text delivered to a woken recipient; also the standalone `unit nudge` default. */
const DELIVERY_DOORBELL = "You have unread mail — check your inbox.";
/**
* The first-turn doorbell `unit spawn` delivers to a freshly-opened paned peer — the instruction
* itself, not a notification that context is already populated. It names the brief's **file path**
* and tells the peer to read it and begin, so pickup does not depend on a SessionStart hook firing
* in the child (superseding ADR-0027, which split payload-delivery from turn-delivery).
*
* The path is named, never the brief's body: the brief is still written to its file and still never
* typed into the pane, so a long brief costs one line here however large it is, and a re-submit on
* the boot race re-types this instruction rather than the payload.
*/
function spawnDoorbell(briefPath) {
	return `Read your brief at ${briefPath}, then begin work.`;
}
/** Where the wake's neutral-path copies of briefs live: `$XDG_CACHE_HOME/legion-briefs`, else `~/.cache/legion-briefs`. */
function defaultBriefCacheDir(env = process.env) {
	return join(env.XDG_CACHE_HOME || join(homedir(), ".cache"), "legion-briefs");
}
/**
* The path the wake names for a brief: a copy at `<cacheDir>/<id>.md`, refreshed on every wake, the
* hub file staying canonical. The hub path (`~/.agents/cyberlegion/data/<id>/brief.md`) is blocked
* by Grok's provider policy check when a first turn names it (issue #330); the copy's path carries
* neither `.agents` nor `cyberlegion`. Best-effort: when the copy cannot be made the hub path is
* named, which is today's wake.
*/
function wakeBriefCopy(briefPath, cacheDir = defaultBriefCacheDir()) {
	try {
		const dest = join(cacheDir, `${basename(dirname(briefPath))}.md`);
		mkdirSync(cacheDir, { recursive: true });
		copyFileSync(briefPath, dest);
		return dest;
	} catch {
		return briefPath;
	}
}
const SPAWN_DOORBELL = /^Readyourbriefat.+,thenbeginwork\.$/;
const RESUME_DOORBELL = /^Yoursessionwasrestartedwithitsconversationresumed—continueyourwork\.Ifyouhavenoearlierconversation,readyourbriefat.+,thenbeginwork\.$/;
/**
* Whether `text`, read out of a peer's input box, is a ring cyberlegion typed — the delivery doorbell,
* a spawn or resume doorbell, or `message`, the one about to be rung — rather than a human's draft. A harness
* can take a ring and put its text back in the box (cursor-agent with a rejected login). Whitespace is
* ignored, since the box wraps the text onto rows wherever it likes.
*/
function isRingText(text, message) {
	const squeeze = (s) => s.replace(/\s+/g, "");
	const box = squeeze(text);
	if (box === "") return false;
	return box === squeeze("You have unread mail — check your inbox.") || SPAWN_DOORBELL.test(box) || RESUME_DOORBELL.test(box) || message !== void 0 && box === squeeze(message);
}
/**
* The first-turn instruction for a restarted session that resumed its conversation. The resume can
* fall back to a fresh session (the harness no longer has the conversation), and the ring cannot tell
* which one took the turn, so it names the brief for a session that finds no earlier conversation.
*/
function resumeDoorbell(briefPath) {
	return `Your session was restarted with its conversation resumed — continue your work. If you have no earlier conversation, read your brief at ${briefPath}, then begin work.`;
}
/**
* A freshly-launched harness cold-boots slower than an already-running peer, so the spawn first-turn
* ring gets a wider retry budget than a plain `mail send` doorbell (nudge's own 10 × 400ms): flush the
* staged buffer for up to ~8s (20 × 400ms) before giving up. The common case still returns after one
* settle cycle once the peer takes the turn — the budget only bounds a slow or stuck boot. Still
* bounded — a harness that never reaches its prompt resolves to a best-effort warning, never a hang.
*/
const SPAWN_NUDGE_OPTS = {
	attempts: 20,
	settleMs: 400
};
/** What a sender reads when a standing owner's home could not give it a presence. */
function homeSpawnWarning(handle, err) {
	const reason = err instanceof Error ? err.message : String(err);
	return `standing owner "${handle}" has a home, but no presence could be spawned: ${reason}${/session backend/.test(reason) ? " — a sender outside any multiplexer pane can reach a running one by setting CYBER_MUX=herdr or CYBER_MUX=tmux" : ""}`;
}
/** Resolve an agent's live session pane: its recorded pane, else a pane pointer keyed by its id. */
function paneOf(store, id) {
	return loadAgent(store, id)?.pane?.id ?? store.findPaneByAgentId(id);
}
/**
* Best-effort wake the recipient of a just-delivered message so it checks its inbox. A peer's live
* session pane, a standing owner's bound presence (`unit claim` — the live unit standing in for it,
* an exited one falling back below), or — with neither — the hub's bound main pane, is rung via the
* nudge submit-verify path (a taken turn, not fire-and-forget). Durable delivery already happened;
* the ring is opportunistic on top, so a legitimate no-op (`--no-nudge`, a headless/absent recipient
* with no live pane, a standing-owner send with no presence and no main pane bound, or a
* self-addressed send) rings nothing, and a ring that never completes within nudge's retry cap is
* swallowed into a warning. This never throws — it can never fail the send.
*
* The adapter is resolved lazily via `getAdapter`, invoked only once a pane to ring is confirmed and
* inside the same swallowing try — so a session with no mux backend (where `selectSessionAdapter`
* throws) is just a no-op wake, never a failed send.
*/
async function wakeRecipient(store, getAdapter, exec, input, nudgeOpts, guardOpts) {
	if (input.noNudge) return { rung: false };
	const recipient = loadAgent(store, input.toId);
	if (!recipient) return { rung: false };
	let pane;
	let harness;
	let focusGated = false;
	let spawnWarning;
	if (recipient.kind === "standing") {
		let presenceUnit = presenceOf(store, recipient);
		if (!presenceUnit && recipient.home && input.spawnHome) try {
			const outcome = await input.spawnHome(recipient);
			if (outcome.kind === "existing") presenceUnit = outcome.presence;
			else {
				const warning = outcome.trustBlocked ?? outcome.warning;
				return {
					rung: outcome.rung,
					pane: outcome.pane,
					spawned: outcome.presence.id,
					...warning ? { warning } : {}
				};
			}
		} catch (err) {
			spawnWarning = homeSpawnWarning(recipient.handle, err);
		}
		if (presenceUnit) {
			pane = paneOf(store, presenceUnit.id);
			harness = presenceUnit.harness;
		} else {
			pane = store.getMainPane();
			focusGated = true;
		}
	} else {
		pane = paneOf(store, recipient.id);
		harness = recipient.harness;
	}
	const result = await ringResolved();
	if (!spawnWarning) return result;
	return {
		...result,
		warning: result.warning ? `${spawnWarning}; ${result.warning}` : spawnWarning
	};
	async function ringResolved() {
		if (!pane) return { rung: false };
		if (pane === paneOf(store, input.fromId)) return { rung: false };
		if (focusGated) {
			let focused;
			try {
				focused = getAdapter().isPaneFocused(exec, { id: pane });
			} catch {
				focused = void 0;
			}
			if (focused === false) return {
				rung: false,
				pane
			};
		}
		try {
			const adapter = getAdapter();
			const target = { id: pane };
			await withDraftGuard(adapter, exec, target, () => ringTurn(adapter, exec, target, DELIVERY_DOORBELL, {
				...nudgeOpts,
				harness
			}), {
				...guardOpts,
				harness,
				ownText: (text) => isRingText(text)
			});
			return {
				rung: true,
				pane
			};
		} catch (err) {
			return {
				rung: false,
				pane,
				warning: err instanceof Error ? err.message : String(err)
			};
		}
	}
}
/**
* Best-effort deliver a freshly-spawned paned peer's first turn so it acts on its brief with no
* human nudge. A paned agent boots to an idle prompt — the brief sits unread on disk and the model
* takes no turn on its own, unlike a subagent (where the caller's Task call IS the turn). So `unit
* spawn` rings the instruction (`spawnDoorbell`, naming the brief's file path) over the
* boot-race-aware `nudge` submit-verify path (a taken turn, never typing the brief itself), the same
* best-effort ring `wakeRecipient` gives `mail send`: the spawn (worktree, session, registry record)
* is the guaranteed effect and the ring is opportunistic on top, so `--no-wake` rings nothing and a
* ring that never completes within the retry budget is swallowed into a warning. This never throws —
* it can never fail the spawn.
*
* The ring counts only once the harness posts the doorbell (`requirePosted`), not merely once it
* leaves the input box: a doorbell typed before a booting harness drew its box vanishes the same way,
* and nothing else will tell the peer its brief exists. A fresh session has no earlier copy to
* scroll away, so the posted copy is a reliable sign here.
*
* The adapter is resolved lazily via `getAdapter` inside the same swallowing try, so even a session
* whose backend has since gone away (where `selectSessionAdapter` would throw) degrades to a warned
* no-op rather than a failed spawn.
*/
async function wakeSpawn(getAdapter, exec, input, nudgeOpts = SPAWN_NUDGE_OPTS, guardOpts) {
	if (input.noWake) return { rung: false };
	try {
		const adapter = getAdapter();
		const doorbell = (input.resumed ? resumeDoorbell : spawnDoorbell)(wakeBriefCopy(input.briefPath, input.briefCacheDir));
		const harness = input.harness;
		const refuse = harness ? (screen) => blockedScreen(harness, screen) : void 0;
		const already = refuse?.(adapter.read(exec, input.target).text ?? "");
		if (already) throw new RingRefused(already);
		await withDraftGuard(adapter, exec, input.target, () => ringTurn(adapter, exec, input.target, doorbell, {
			...nudgeOpts,
			requirePosted: true,
			harness: input.harness,
			refuse
		}), {
			...guardOpts,
			harness: input.harness,
			ownText: (text) => isRingText(text)
		});
		return {
			rung: true,
			pane: input.target.id
		};
	} catch (err) {
		const warning = err instanceof Error ? err.message : String(err);
		const blocked = err instanceof RingRefused ? { blocked: err.reason } : {};
		return {
			rung: false,
			pane: input.target.id,
			warning,
			...blocked
		};
	}
}
// src/mux-select.ts
/**
* Backend selection via cyber-mux's two-mode mux probe, normalized through the transitional
* `$CYBERLEGION_MUX*` → `$CYBER_MUX*` env seam (`mux-env.ts`) — tmux/herdr map to their existing
* cyber-mux adapters.
*
* cyber-mux detects MORE backends than `unit/registry`'s `AgentRecord.pane` can carry a locator
* under (`'tmux' | 'herdr'` only). A DETECTED wezterm/zellij is refused HERE, before anything opens,
* naming the backend it found (mux.feature: "a detected backend a unit record cannot carry is
* refused before opening anything") — driving it would open a real pane no record could name,
* stranding a live session `prune` can never reap and no caller can nudge. Anything else (`none`,
* `screen`) falls through to the plain "no backend" refusal, unchanged from before the migration.
*/
function selectSessionAdapter(env, exec = realExec) {
	const probe = probeMultiplexer(exec, normalizeMuxEnv(env));
	if (probe.mux === "tmux") return tmuxMuxAdapter;
	if (probe.mux === "herdr") return herdrMuxAdapter;
	if (probe.mux === "wezterm" || probe.mux === "zellij") throw new Error(`spawn detected ${probe.mux}, a backend unit/registry cannot store a pane locator under (only tmux and herdr) — refusing before opening anything`);
	throw new Error("spawn requires a session backend — run inside tmux ($TMUX) or herdr ($HERDR_ENV=1)");
}
// src/workspace-label.ts
/** Leading actions that tear down or revert — the `A2-` class, checked first. */
const TEARDOWN_ACTIONS = /* @__PURE__ */ new Set([
	"clean",
	"cleanup",
	"decommission",
	"delete",
	"deprecate",
	"disable",
	"drop",
	"prune",
	"purge",
	"remove",
	"retire",
	"revert",
	"revoke",
	"rollback",
	"teardown",
	"undo",
	"uninstall",
	"unregister"
]);
/** Leading actions that only look and report — the `9S-` class, checked after teardown. */
const RECON_ACTIONS = /* @__PURE__ */ new Set([
	"analyze",
	"assess",
	"audit",
	"check",
	"compare",
	"debug",
	"diagnose",
	"evaluate",
	"examine",
	"explain",
	"explore",
	"find",
	"identify",
	"inspect",
	"investigate",
	"locate",
	"measure",
	"profile",
	"read",
	"reproduce",
	"research",
	"review",
	"scan",
	"survey",
	"trace",
	"triage",
	"verify"
]);
/**
* Leading actions that build or change — the `2B-` class. `2B-` is also the code for a brief whose
* lead matches nothing at all, but the two cases differ in the SUBJECT: a recognized action is
* dropped from it (the code already says "build"), an unrecognized leading word is kept (it is the
* subject's own first noun, and dropping it would strip real signal).
*/
const BUILD_ACTIONS = /* @__PURE__ */ new Set([
	"add",
	"backfill",
	"build",
	"create",
	"document",
	"enable",
	"extend",
	"fix",
	"generalize",
	"harden",
	"implement",
	"introduce",
	"make",
	"migrate",
	"move",
	"port",
	"refactor",
	"rename",
	"replace",
	"rework",
	"ship",
	"split",
	"support",
	"swap",
	"update",
	"wire",
	"write"
]);
/** Dropped when it leads the subject — an article carries no identifying signal. */
const LEADING_ARTICLES = /* @__PURE__ */ new Set([
	"a",
	"an",
	"the"
]);
/**
* Resolve the label a `workspace` placement opens under. Total width never exceeds `LABEL_CAP`, and
* the result always carries a code — a brief that yields no usable subject falls back to the unit's
* own short id rather than to a bare code.
*/
function deriveWorkspaceLabel(input) {
	const briefWords = tokenize(firstNonEmptyLine(input.brief));
	const lead = briefWords[0];
	let code = "2B-";
	let leadIsAction = false;
	if (lead && TEARDOWN_ACTIONS.has(lead)) {
		code = "A2-";
		leadIsAction = true;
	} else if (lead && RECON_ACTIONS.has(lead)) {
		code = "9S-";
		leadIsAction = true;
	} else if (lead && BUILD_ACTIONS.has(lead)) leadIsAction = true;
	let subjectWords;
	if (input.handle) subjectWords = tokenize(input.handle);
	else {
		subjectWords = leadIsAction ? briefWords.slice(1) : briefWords.slice();
		if (subjectWords[0] && LEADING_ARTICLES.has(subjectWords[0])) subjectWords.shift();
	}
	const subject = fitWords(subjectWords, 27) || input.id.slice(0, 6);
	return `${code}${subject}`;
}
/** The brief's first line with any content — a leading blank line is not the subject. */
function firstNonEmptyLine(brief) {
	for (const line of brief.split("\n")) if (line.trim() !== "") return line;
	return "";
}
/** Lowercase alphanumeric runs; every other character is a separator, never part of a word. */
function tokenize(text) {
	return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w !== "");
}
/**
* Join whole words with `-` while they fit `budget`, so the label ends on a complete word rather
* than mid-word. A single first word wider than the whole budget is hard-truncated — that is the
* only case where a label can end mid-word, and the alternative is no subject at all.
*/
function fitWords(words, budget) {
	if (words.length === 0) return "";
	let out = words[0].slice(0, budget);
	for (const word of words.slice(1)) {
		const next = `${out}-${word}`;
		if (next.length > budget) break;
		out = next;
	}
	return out;
}
// src/session.ts
/** How each harness's own CLI is launched in the new pane. */
const LAUNCH_MAP = {
	claude: "claude",
	cursor: "cursor-agent",
	codex: "codex",
	grok: "grok"
};
/** The launch map a new spawn may name: grok is in it only when the grok executable resolves. */
function visibleLaunchMap(grokResolves) {
	if (grokResolves) return LAUNCH_MAP;
	const { grok: _grok, ...rest } = LAUNCH_MAP;
	return rest;
}
/**
* Per-harness fresh-context ("reset") command `clear` injects into a warm peer's pane to return
* its conversation to a cold context without tearing the pane/session down — keyed on genuine
* fresh-context semantics, never on the literal word "clear".
*/
const RESET_MAP = {
	claude: "/clear",
	codex: "/clear",
	copilot: "/clear",
	cursor: "/new-chat",
	grok: "/new"
};
/**
* Harnesses whose apparent "clear" command does NOT truly empty the model context — e.g. gemini's
* `/clear` wipes only the terminal screen, leaving the model's own context stale. There is no
* honest fresh-context command for these, so they are refused explicitly rather than lumped in
* with a harness that is merely unmapped.
*/
const FALSE_FRIEND_HARNESSES = /* @__PURE__ */ new Set(["gemini"]);
/**
* Resolve `harness`'s own fresh-context command from the reset map. String-keyed (not `Harness`)
* so it also guards a harness present in `LAUNCH_MAP`/`identity.ts`'s `Harness` union but not yet
* given an honest reset mapping here. Throws rather than guessing:
* - a known false-friend harness (its "clear" only clears the screen, not the context)
* - any harness absent from the map entirely
*/
function resetCommandFor(harness) {
	const mapped = RESET_MAP[harness];
	if (mapped) return mapped;
	if (FALSE_FRIEND_HARNESSES.has(harness)) throw new Error(`"${harness}" has no honest fresh-context command — its own "/clear" clears only the terminal screen, not the model context, so unit clear refuses to send a false-friend reset that would leave stale context behind`);
	throw new Error(`"${harness}" is not in the reset map (${Object.keys(RESET_MAP).join(" | ")}) — unit clear refuses to guess a command`);
}
/** The primary checkout of the repository containing `repo`, asked of git from inside it (`git -C`)
* rather than from the process cwd. */
async function primaryRootOfRepo(exec, repo) {
	try {
		return await primaryRoot({
			from: resolve(repo),
			exec: asyncExec(exec)
		});
	} catch {
		throw new Error(`--repo ${repo} is not inside a git repository`);
	}
}
/** The primary checkout of the repository containing `dir`, or `undefined` when `dir` is in no git
* repository — for a folder that may sit outside any repository, where there is no primary checkout
* to keep a unit out of. */
function primaryRootOf$1(exec, dir) {
	const at = resolve(dir);
	try {
		return resolvePrimaryRoot((cmd, args) => exec(cmd, cmd === "git" ? [
			"-C",
			at,
			...args
		] : args));
	} catch {
		return;
	}
}
/**
* The start point for a new unit worktree. A caller's local HEAD is often behind its upstream, and a
* unit cut from it starts stale and has to rebase before doing anything, so the default is origin's
* default branch, fetched first. Every way that can fail falls back to local HEAD and names why —
* a spawn never fails for being offline.
*/
function resolveSpawnBase(exec, primaryRoot, base) {
	if (base) return { ref: base };
	const git = (...args) => exec("git", [
		"-C",
		primaryRoot,
		...args
	]);
	const local = (fallback) => ({
		ref: "HEAD",
		fallback
	});
	if (git("remote", "get-url", "origin") === null) return local("there is no origin remote");
	if (git("fetch", "--quiet", "origin") === null) return local("the fetch of origin failed");
	const head = git("symbolic-ref", "--quiet", "--short", "refs/remotes/origin/HEAD");
	if (!head) return local("origin's default branch is unknown (origin/HEAD is not set)");
	return { ref: head };
}
/**
* Launch a new peer session as a genuine sibling unit: lease a git worktree distinct from the primary
* checkout (refuse the primary checkout), open a session backend (tmux or herdr) with its cwd set to
* that worktree, pre-register the peer, and drop its brief as a file — never typed into its prompt.
* Nothing loads that file for the peer: it is the spawn wake that tells the peer to go read it, naming
* its path (`spawnAndWake` below, and ADR-0032). `spawn` alone therefore leaves a peer sitting idle
* with its brief unread, which is why callers want `spawnAndWake`.
*
* The worktree comes from the worktree library's `acquire` (`cyber-agentkit/worktrees`): an
* idle worktree a closed unit released is recycled onto the new branch, and only when none is idle is
* a new one created, at the library's own slot path (`<parent>/<repo>.worktrees/<repo>-<n>`) — a
* sibling of the primary checkout, never nested inside it. The unit holds the lease until `unit close`
* releases it. A `--worktree-path` names a path outside the library's naming, so that spawn bypasses
* the library: the worktree is created there, holds no lease, and close removes it as before.
*
* The registry/mailbox itself lives in the global hub — the hub addresses units across project and
* worktree boundaries, but a unit's checkout is necessarily scoped to this one project's git remote.
*/
async function spawn(ctx, input) {
	ctx.store.ensureMarker();
	const env = ctx.env ?? process.env;
	const exec = ctx.exec ?? realExec;
	const sessionAdapter = selectSessionAdapter(env, exec);
	const normalizedEnv = normalizeMuxEnv(env);
	const harness = input.harness;
	const launchMap = visibleLaunchMap(grokExecutableResolves(ctx));
	if (!harness || !(harness in launchMap)) throw new Error(`spawn needs a --harness in the launch map (${Object.keys(launchMap).join(" | ")})`);
	const brief = resolveBrief(input);
	if (brief == null) throw new Error("spawn needs a brief — pass --task <text>, --task - (stdin), or --brief-file <path>");
	if (input.cwd && (input.branch || input.worktreePath || input.repo || input.base)) throw new Error("--cwd cannot combine with the worktree-creating flags --branch/--worktree-path/--repo/--base");
	const id = randomId();
	const primaryRoot$1 = input.cwd !== void 0 && input.cwdOwnRepo === true ? primaryRootOf$1(exec, input.cwd) : input.repo ? await primaryRootOfRepo(exec, input.repo) : await primaryRoot({ exec: asyncExec(exec) });
	const launch = input.command ?? launchMap[harness];
	const launchLine = () => composeLaunchLine(ctx, sessionAdapter.name, id, launch) + EXIT_ECHO;
	const from = callerPane(sessionAdapter, normalizedEnv);
	let cwd;
	let worktree;
	let sharedWorktree;
	let base;
	let reused;
	let target;
	if (input.cwd) {
		if (!existsSync(input.cwd)) throw new Error(`--cwd directory must already exist: ${input.cwd}`);
		cwd = resolve(input.cwd);
		if (primaryRoot$1 !== void 0) assertDistinctFromPrimary(cwd, primaryRoot$1);
		worktree = null;
		sharedWorktree = sharedCheckoutAt(ctx.store, exec, cwd);
		const at = input.at ?? "tab";
		target = sessionAdapter.open(exec, {
			cwd,
			launch: launchLine(),
			at,
			from,
			...labelFor(at, input, brief, id)
		});
	} else {
		if (primaryRoot$1 === void 0) throw new Error("a worktree spawn needs a primary checkout");
		const branch = input.branch ?? `cyberlegion/unit-${id}`;
		const at = input.at ?? "workspace";
		if (input.worktreePath) assertDistinctFromPrimary(resolve(input.worktreePath), primaryRoot$1);
		base = resolveSpawnBase(exec, primaryRoot$1, input.base);
		const label = labelFor(at, input, brief, id);
		const atomic = at === "workspace" ? sessionAdapter.worktree : void 0;
		let opened;
		const create = atomic ? async (req) => {
			const made = atomic.createInWorkspace(exec, {
				primaryRoot: primaryRoot$1,
				branch,
				path: req.path,
				base: req.base,
				launch: launchLine(),
				...label
			});
			assertDistinctFromPrimary(made.worktree.root, primaryRoot$1);
			opened = made.target;
		} : gitWorktreeCreator(asyncExec(exec));
		let root;
		if (input.worktreePath) {
			await create({
				primaryRoot: primaryRoot$1,
				path: input.worktreePath,
				base: base.ref,
				branch
			});
			root = resolve(input.worktreePath);
			worktree = {
				root,
				branch,
				primaryRoot: primaryRoot$1
			};
		} else {
			const holder = leaseHolder(id);
			const lease = await libraryLeases.acquire({
				primaryRoot: primaryRoot$1,
				holder,
				branch,
				base: base.ref,
				exec: asyncExec(exec),
				ignore: LEASE_IGNORE,
				create
			});
			root = lease.worktree;
			reused = lease.reused;
			worktree = {
				root,
				branch,
				primaryRoot: primaryRoot$1,
				lease: {
					leaseId: lease.leaseId,
					holder
				}
			};
		}
		assertDistinctFromPrimary(root, primaryRoot$1);
		ensureMarker(join(root, ".agents", "cyberlegion"));
		cwd = root;
		target = opened ?? (atomic ? atomic.openInWorkspace(exec, {
			primaryRoot: primaryRoot$1,
			path: root,
			launch: launchLine(),
			...label
		}).target : sessionAdapter.open(exec, {
			cwd,
			launch: launchLine(),
			at,
			from,
			...label
		}));
	}
	const ts = new Date(ctx.now?.() ?? Date.now()).toISOString();
	const muxName = sessionAdapter.name;
	const rec = {
		id,
		handle: input.handle ?? id.slice(0, 6),
		harness,
		cwd,
		worktree,
		...sharedWorktree ? { sharedWorktree } : {},
		pane: openedPaneLocator(exec, muxName, target.id, ctx.env ?? process.env),
		status: "active",
		createdAt: ts,
		lastSeen: ts,
		brief: paths.briefFile(ctx.store.root, id),
		launch,
		...resolveSelfId(ctx) ? { spawnedBy: resolveSelfId(ctx) } : {}
	};
	saveAgent(ctx.store, rec);
	ctx.store.putPaneIndex(target.id, id);
	ctx.store.writeBrief(id, composeBrief(brief, input.briefInstructions));
	return {
		agent: rec,
		pane: target.id,
		launch,
		...base ? { base } : {},
		...reused !== void 0 ? { reused } : {}
	};
}
/**
* `unit spawn` end to end: open the peer, then deliver its first turn.
*
* The two acts live together here rather than at the CLI call site so the **brief path the doorbell
* names is derived from the record `spawn` just wrote**, not handed in by a caller. That is the
* point of the seam: a caller cannot ring with the wrong path because it supplies no path — an
* empty string, a stale path, or the brief's whole body are all unrepresentable here, rather than
* merely untested.
*
* The ring is best-effort on top of the guaranteed spawn effect (worktree + session + registry
* record): `--no-wake` rings nothing, and a ring that never completes is reported as a warning on
* the result rather than thrown, so it can never fail a spawn that already landed.
*
* Before the ring, the harness's folder-trust prompt is answered (`answerTrustPrompt`), with or
* without `--no-wake`: a unit stuck at that prompt never reads its brief, and the doorbell typed into
* it would answer it wrongly (Claude Code's focused option is "No, exit"). A worktree spawn made the
* folder from the caller's own repository, so its prompt is accepted. A `--cwd` folder was not made
* here, so its prompt is left for a person. A prompt left showing either way rings nothing and is
* reported as `trustBlocked`, a failure the caller must surface, not a best-effort warning. So is a
* pane that shows a dialog spawn does not know, or has gone back to the shell, whether seen while
* the prompt is watched for or when the doorbell is about to be typed.
*/
async function spawnAndWake(ctx, input, options = {}) {
	const res = await spawn(ctx, input);
	const trust = await settleSpawnTrust(ctx, res, options);
	if (trust.trustBlocked) return {
		...res,
		...trust
	};
	return {
		...res,
		...await ringSpawnFirstTurn(ctx, res, trust, options)
	};
}
/**
* Settle a just-spawned unit's folder-trust prompt — the first half of `spawnAndWake` after the spawn
* itself. Split from the ring so `spawnPresence` (`presence-spawn.ts`) can hold the presence lock
* across this step and release it before the ring. `trustFolder` says a person already vouched for
* this folder (a standing owner's registered home), so its prompt is accepted as a worktree spawn's is.
*/
async function settleSpawnTrust(ctx, res, options) {
	const trust = await settleTrust(ctx, res, options.trustOpts, options.trustFolder);
	if ("message" in trust) return {
		rung: false,
		trust: trust.state,
		trustBlocked: trust.message
	};
	return {
		rung: false,
		trust: trust.state
	};
}
/** Ring a just-spawned unit's first turn once its trust prompt has settled — the second half of
* `spawnAndWake`. */
async function ringSpawnFirstTurn(ctx, res, trust, options) {
	const env = ctx.env ?? process.env;
	const exec = ctx.exec ?? realExec;
	const briefPath = res.agent.brief;
	const wake = await wakeSpawn(() => selectSessionAdapter(env, exec), exec, {
		target: { id: res.pane },
		briefPath: briefPath ?? "",
		noWake: options.noWake || !briefPath,
		harness: res.agent.harness
	}, options.nudgeOpts);
	if (wake.blocked) {
		const at = {
			harness: res.agent.harness,
			folder: res.agent.cwd,
			pane: res.pane
		};
		return {
			rung: false,
			trust: wake.blocked === "trust" ? "needs-human" : wake.blocked,
			trustBlocked: blockedMessage(wake.blocked, at)
		};
	}
	return {
		rung: wake.rung,
		trust: trust.trust,
		...wake.warning ? { warning: wake.warning } : {}
	};
}
/**
* Answer the new pane's folder-trust prompt, if its harness shows one. A backend that cannot be
* resolved leaves nothing to read, which is no evidence of a prompt: the ring's own containment
* reports that backend.
*/
async function settleTrust(ctx, res, opts, trustFolder = false) {
	const exec = ctx.exec ?? realExec;
	let adapter;
	try {
		adapter = selectSessionAdapter(ctx.env ?? process.env, exec);
	} catch {
		return { state: "unsettled" };
	}
	return answerTrustPrompt(adapter, exec, { id: res.pane }, {
		harness: res.agent.harness,
		folder: res.agent.cwd,
		pane: res.pane,
		policy: res.agent.worktree || trustFolder ? "accept" : "ask"
	}, opts);
}
/**
* The label a `workspace` placement opens under — the short human-scannable name that makes a unit's
* own visible space findable by eye (`console/workspace-label.ts` owns the naming rule). Only the
* `workspace` placement carries one: a pane or tab lives inside a space the caller is already
* looking at, so it has nothing of its own to name. Spread into the adapter options, so a
* non-workspace placement passes no `label` key at all rather than an explicit `undefined`.
*
* The gate is load-bearing, not defensive: cyber-mux names whatever tier `at` opens — a workspace,
* a tab, or a pane — so passing a label on a `tab` placement would rename the caller's own tab.
* Exported so that gate is tested directly rather than only through a backend's arguments.
*/
function labelFor(at, input, brief, id) {
	if (at !== "workspace") return {};
	return { label: deriveWorkspaceLabel({
		brief,
		handle: input.handle,
		id
	}) };
}
/**
* The line typed into a unit's new pane: the PATH shim that re-invokes this CLI (when the caller
* supplied `ctx.self`), the multiplexer env prefix, then the harness launch command. Writes the shim
* as a side effect, so call it only past every refusal, right before the session opens. Shared by
* `spawn` and `unit restart` so a restarted unit boots exactly as a spawned one does.
*
* `bindSelf` has the new pane run `unit rebind <id>` through the shim before the harness starts, so
* the session binds itself to the unit even when the caller dies before its own bind write. It needs
* the shim, so a context with no recorded invocation gets no bind step.
*/
function composeLaunchLine(ctx, muxName, id, launch, options = {}) {
	const shim = ctx.self ? writeSelfShim(paths.dataDir(ctx.store.root, id), ctx.self) : void 0;
	const bind = shim && options.bindSelf ? `${shellQuote$1(shim)} unit rebind ${shellQuote$1(id)} --space ${shellQuote$1(ctx.store.root)} >/dev/null 2>&1; ` : "";
	const prefix = `${shim ? shimEnvPrefix(shim) : ""}${muxEnvPrefix(muxName)}`;
	return `${bind}${prefix}${launch}${options.fallback ? ` || ${prefix}${options.fallback}` : ""}`;
}
/**
* How each harness resumes a conversation by id, appended to the unit's own launch command. Cursor is
* absent: its hook's id is not confirmed to be the chat id `cursor-agent --resume` takes, so a cursor
* unit restarts fresh and is rebriefed.
*/
const RESUME_MAP = {
	claude: (id) => `--resume ${shellQuote$1(id)}`,
	codex: (id) => `resume ${shellQuote$1(id)}`
};
/**
* The launch that resumes `conversation`, or undefined when this harness has no resume here or the
* launch is not the harness's own command — a wrapper script may not take the harness's flags.
*/
function resumeLaunch(harness, launch, conversation) {
	const resume = RESUME_MAP[harness];
	if (!resume || launch.split(/\s+/)[0] !== LAUNCH_MAP[harness]) return void 0;
	return `${launch} ${resume(conversation)}`;
}
/**
* Put the shim's directory first on PATH, so a brief's bare `cyberlegion` runs it, and name the shim
* itself in `$CYBERLEGION_CLI`. The plugin's hook runs outside that PATH lookup (and a PATH lookup
* cannot tell this shim from a stale global install), so it reads the variable instead: set only
* here, it marks a spawned session and names the CLI that spawned it.
*/
function shimEnvPrefix(shim) {
	return `PATH=${shellQuote$1(dirname(shim))}:"$PATH" CYBERLEGION_CLI=${shellQuote$1(shim)} `;
}
/**
* The env prefix typed ahead of the launch command so the spawned peer inherits the caller's
* multiplexer fast-path and never has to run its own ancestry discovery (`$CYBER_MUX` /
* `$CYBER_MUX_PANE`). `VAR=val cmd` scopes the vars to that one process (and its children)
* without needing `export`. tmux natively sets `$TMUX_PANE` for a pane's own processes, so the
* pane var is expanded by the child's own shell rather than baked in here.
*/
function muxEnvPrefix(muxName) {
	if (muxName === "tmux") return "CYBER_MUX=tmux CYBER_MUX_PANE=$TMUX_PANE ";
	if (muxName === "herdr") return "CYBER_MUX=herdr ";
	return "";
}
/**
* The argv that re-invokes the running CLI exactly: this node binary, its loader flags (tsx under
* `pnpm cl dev`), and the entry script with symlinks resolved — so an `npx` or `.bin` link reaches
* the same file it ran from, never whatever the name resolves to later.
*/
function selfInvocation() {
	const entry = process.argv[1];
	return [
		process.execPath,
		...process.execArgv,
		...entry ? [realpathSync(entry)] : []
	];
}
/**
* Write `<dataDir>/bin/cyberlegion`, a POSIX shim that execs `self` with the caller's arguments,
* and return its path. A spawned session gets that directory first on its PATH, so the
* `cyberlegion` a brief tells it to run is the install that spawned it: nothing is resolved from
* the registry or the session's own PATH at report time.
*/
function writeSelfShim(dataDir, self) {
	const dir = join(dataDir, "bin");
	mkdirSync(dir, { recursive: true });
	const shim = join(dir, "cyberlegion");
	writeFileSync(shim, `#!/bin/sh\nexec ${self.map(shellQuote$1).join(" ")} "$@"\n`);
	chmodSync(shim, 493);
	return shim;
}
/** Single-quote `s` for a POSIX shell, so any path survives word splitting and expansion. */
function shellQuote$1(s) {
	return `'${s.replaceAll("'", "'\\''")}'`;
}
/**
* Resolve a unit's live session pane from a ref, or throw naming the ref. The one place
* focus/nudge/read agree on what "addressable" means — a record's own pane, else a pane pointer
* keyed by its id (a herdr peer stores its pane only in that index).
*/
function paneTargetOf(ctx, ref) {
	const agent = typeof ref === "string" ? resolveAgent(ctx.store, ref) : selectAgent(ctx.store, ref);
	const pane = agent.pane?.id ?? ctx.store.findPaneByAgentId(agent.id);
	if (!pane) throw new Error(`unit "${typeof ref === "string" ? ref : agent.id}" has no known session pane`);
	return {
		agent,
		target: { id: pane }
	};
}
/**
* Move input focus to a peer's session, named by a ref or picked by a `UnitSelector` (its worktree's
* branch or repo — exactly one live match, never a pick among several). The adapter beams the attached view all the way there —
* across workspace and tab — rather than no-opping when the peer sits outside the caller's current
* workspace, and surfaces a backend failure instead of reporting a false success.
*
* Lives here rather than inline in the CLI for the same reason `spawnAndWake` does: composed at the
* call site it took a hardcoded `realExec`, so the operation could not be driven with an injected
* exec and its success path was unreachable from a test.
*/
function focusUnit(ctx, ref) {
	const { agent, target } = paneTargetOf(ctx, ref);
	const exec = ctx.exec ?? realExec;
	selectSessionAdapter(ctx.env ?? process.env, exec).focus(exec, target);
	return {
		agent,
		pane: target.id
	};
}
/**
* Ring a peer's session as a **taken turn**, not fire-and-forget: `nudge` submits, reads the pane
* back to confirm the text is no longer staged, and flushes the staged buffer (never re-typing) up
* to a bounded cap — then throws if the peer never took the turn. A doorbell must carry text; an
* empty ring is a no-op, so the default points the peer at its inbox. The ring waits out a human's
* unsent draft in the peer's input box first (`withDraftGuard`).
*/
async function nudgeUnit(ctx, ref, options = {}) {
	const { agent, target } = paneTargetOf(ctx, ref);
	const exec = ctx.exec ?? realExec;
	const message = options.message || "You have unread mail — check your inbox.";
	const adapter = selectSessionAdapter(ctx.env ?? process.env, exec);
	const result = await withDraftGuard(adapter, exec, target, () => ringTurn(adapter, exec, target, message, options.nudgeOpts), {
		...options.guardOpts,
		harness: agent.harness,
		ownText: (text) => isRingText(text, message)
	});
	return {
		agent,
		pane: target.id,
		message,
		resubmits: result.resubmits
	};
}
/** Scrape the trailing output of a peer's session screen. */
function readUnit(ctx, ref, options = {}) {
	const { agent, target } = paneTargetOf(ctx, ref);
	const exec = ctx.exec ?? realExec;
	const output = selectSessionAdapter(ctx.env ?? process.env, exec).read(exec, target, { lines: options.lines }).text;
	return {
		agent,
		pane: target.id,
		output
	};
}
/**
* Reset a warm peer's context to cold WITHOUT tearing anything down — injects the peer's own
* harness fresh-context command (`resetCommandFor`) into its pane through the session adapter.
* Warmth is the unit (pane/process stays warm — no cold-start), coldness is the context. The
* command is resolved (and any false-friend/unmapped harness throws) BEFORE anything is sent, so
* a fail-loud harness never has anything typed into its pane. Touches neither the registry record
* nor the worktree — `close` (`decommission`) owns teardown. The reset waits out a human's unsent
* draft in the peer's input box first (`withDraftGuard`) — typed onto one, it would submit both.
*/
async function clearUnit(ctx, ref, options = {}) {
	const { agent, target } = paneTargetOf(ctx, ref);
	const pane = target.id;
	if (!agent.harness) throw new Error(`unit "${ref}" has no harness on record — cannot resolve its reset command`);
	const command = resetCommandFor(agent.harness);
	const env = ctx.env ?? process.env;
	const exec = ctx.exec ?? realExec;
	const adapter = selectSessionAdapter(env, exec);
	await withDraftGuard(adapter, exec, target, async () => adapter.submit(exec, target, command), {
		...options.guardOpts,
		harness: agent.harness,
		ownText: (text) => isRingText(text)
	});
	return {
		agent,
		pane,
		command
	};
}
/** The brief file's text: the task alone, or — when the harness took no instructions on its command
* line — the def's instructions under their own heading ahead of it, so the peer can see they reach
* it as a user turn rather than a system prompt. */
function composeBrief(brief, instructions) {
	if (!instructions) return brief;
	return `## Agent instructions\n\n${instructions}\n\n## Brief\n\n${brief}`;
}
/** Resolve a spawn brief from --brief-file, --task -, or --task <text>; null if no source given. */
function resolveBrief(input, readStdin = () => readFileSync(0, "utf8")) {
	if (input.briefFile) return readFileSync(input.briefFile, "utf8");
	if (input.task === "-") return readStdin();
	if (input.task != null && input.task !== "") return input.task;
	return null;
}
// src/agentdef/resolve.ts
function parseAgentDefFile(text) {
	const m = /^---\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n)?([\s\S]*)$/.exec(text);
	if (!m) return {
		fm: {},
		instructions: text.trim()
	};
	const [, block, rest] = m;
	const fm = {};
	const lines = block.split("\n");
	let i = 0;
	while (i < lines.length) {
		const line = lines[i].replace(/\r$/, "");
		if (line.trim() === "" || line.trim().startsWith("#")) {
			i++;
			continue;
		}
		if (line.length - line.trimStart().length > 0) {
			i++;
			continue;
		}
		const idx = line.indexOf(":");
		if (idx === -1) {
			i++;
			continue;
		}
		const key = line.slice(0, idx).trim();
		let value = line.slice(idx + 1).trim();
		i++;
		if (value === ">" || value === ">-" || value === "|" || value === "|-") {
			const parts = [];
			while (i < lines.length) {
				const l = lines[i].replace(/\r$/, "");
				if (l.trim() === "") {
					i++;
					continue;
				}
				if (l.length - l.trimStart().length === 0) break;
				parts.push(l.trim());
				i++;
			}
			value = parts.join(value.startsWith("|") ? "\n" : " ");
		}
		fm[key] = unquote(value);
	}
	return {
		fm,
		instructions: rest.trim()
	};
}
function unquote(v) {
	if (v.length >= 2 && (v.startsWith("\"") && v.endsWith("\"") || v.startsWith("'") && v.endsWith("'"))) return v.slice(1, -1);
	return v;
}
function toBool(v) {
	if (v === void 0) return void 0;
	if (v === "true") return true;
	if (v === "false") return false;
}
/** A `harness` tag outside the known set has no launch binary, so a typo fails here, loudly, rather
* than surfacing later as an unlaunchable command. grok is in the set only when its executable
* resolves. */
function toHarness(value, path, grokResolves) {
	const harnesses = Object.keys(visibleLaunchMap(grokResolves));
	if (value === void 0 || harnesses.includes(value)) return value;
	throw new Error(`agent def "${path}" has unknown harness "${value}" — expected one of ${allowedHarnessNames(grokResolves, ", ")}`);
}
function toAgentDef(path, text, fallbackName, grokResolves = false) {
	const { fm, instructions } = parseAgentDefFile(text);
	return {
		name: fm.name ?? fallbackName,
		description: fm.description,
		model: fm.model,
		effort: fm.effort,
		harness: toHarness(fm.harness, path, grokResolves),
		warm: toBool(fm.warm),
		interactive: toBool(fm.interactive),
		instructions,
		path
	};
}
/** The project's own `.agents/agents/` dir — the convention `agent list`/name-search scans. */
function projectAgentsDir(cwd) {
	return join(projectRoot(cwd), ".agents", "agents");
}
/** Resolve one agent definition, by explicit file or by name search. Throws a clear error when
* neither locates a def — never returns a partial/empty result. */
function resolveAgentDef(input) {
	if (input.file) {
		const path = resolve(input.file);
		if (!existsSync(path)) throw new Error(`agent def file "${input.file}" does not exist`);
		return toAgentDef(path, readFileSync(path, "utf8"), basename(path).replace(/\.md$/, ""), input.grokResolves === true);
	}
	if (!input.name) throw new Error("resolveAgentDef needs a --agent <name> or --agent-file <path>");
	const roots = [...input.searchRoots ?? [], projectAgentsDir(input.cwd)];
	for (const root of roots) {
		const candidate = join(root, `${input.name}.md`);
		if (existsSync(candidate)) return toAgentDef(candidate, readFileSync(candidate, "utf8"), input.name, input.grokResolves === true);
	}
	throw new Error(`no agent definition named "${input.name}" found under .agents/agents/`);
}
/** List every resolvable agent def under `.agents/agents/` (+ any extra search roots). Definitive
* empty array when the dir is absent or empty — never throws for "none found" here (unlike a
* named resolve, listing is inherently zero-or-more). */
function listAgentDefs(input = {}) {
	const roots = [...input.searchRoots ?? [], projectAgentsDir(input.cwd)];
	const seen = /* @__PURE__ */ new Set();
	const defs = [];
	const grokResolves = input.grokResolves === true;
	for (const root of roots) {
		if (!existsSync(root)) continue;
		for (const file of readdirSync(root)) {
			if (!file.endsWith(".md")) continue;
			const path = join(root, file);
			if (seen.has(path)) continue;
			seen.add(path);
			defs.push(toAgentDef(path, readFileSync(path, "utf8"), file.replace(/\.md$/, ""), grokResolves));
		}
	}
	return defs;
}
// src/agentdef/realize.ts
const DEFAULT_HARNESS = "claude";
/** POSIX single-quote a value for safe inclusion in a shell command line. */
function shellQuote(value) {
	return `'${value.replace(/'/g, `'\\''`)}'`;
}
/** Cursor's model + effort, as the model id to launch and whether the effort rode along. Cursor has
* no effort flag, and refuses the `<model>[effort=<level>]` bracket form its `--help` documents
* (#72); `cursor-agent models` lists effort baked into flat ids (`claude-opus-5-high`) instead. So
* the effort travels as the listed `<model>-<level>` id, or the model itself when it already is
* one; with no such id listed, the model launches without the effort. Cursor also refuses an
* effort on its default (`auto[effort=high]`), so with no model there is nothing to launch it on. */
function cursorModel(model, effort, listCursorModels = () => []) {
	if (!model || !effort) return {
		model,
		effortApplied: !effort
	};
	const listed = listCursorModels();
	const suffix = `-${effort}`;
	if (model.endsWith(suffix) && listed.includes(model)) return {
		model,
		effortApplied: true
	};
	const flat = `${model}${suffix}`;
	if (listed.includes(flat)) return {
		model: flat,
		effortApplied: true
	};
	return {
		model,
		effortApplied: false
	};
}
/** The model + effort arguments for claude or codex, which spell effort differently: claude has
* `--effort`, codex only a config override. Cursor's effort rides on its model (`cursorModel`). */
function modelAndEffortArgs(harness, model, effort) {
	const args = model ? ["--model", shellQuote(model)] : [];
	if (!effort || harness === "cursor") return args;
	if (harness === "codex") return [
		...args,
		"-c",
		shellQuote(`model_reasoning_effort="${effort}"`)
	];
	return [
		...args,
		"--effort",
		shellQuote(effort)
	];
}
/** A TOML basic string: JSON's escapes are all legal TOML escapes, and TOML also forbids a raw DEL. */
function tomlBasicString(value) {
	return JSON.stringify(value).replace(/\x7f/g, "\\u007f");
}
/** The instruction arguments for one harness. Only claude has an append-to-system-prompt flag;
* grok takes `--rules`; codex takes a `developer_instructions` config override, added on top of
* its own base instructions. Cursor has no channel at all — its instructions go to the brief instead. */
function instructionArgs(harness, instructions) {
	if (!instructions || harness === "cursor") return [];
	if (harness === "claude") return ["--append-system-prompt", shellQuote(instructions)];
	if (harness === "grok") return ["--rules", shellQuote(instructions)];
	return ["-c", shellQuote(`developer_instructions=${tomlBasicString(instructions)}`)];
}
/** Build the harness launch invocation for a def — explicit `model`/`effort`/`harness` win over the
* def's own tags, which win over the harness default. The def's effort and instructions each go
* through the harness's own control (see `cursorModel`, `modelAndEffortArgs`, `instructionArgs`). */
function realizeLaunch(def, opts = {}) {
	const requested = opts.harness ?? def.harness ?? DEFAULT_HARNESS;
	const harness = opts.grokResolves && requested === "cursor" ? "grok" : requested;
	const effort = opts.effort ?? def.effort;
	const asked = opts.model ?? def.model;
	const cursor = harness === "cursor" ? cursorModel(asked, effort, opts.listCursorModels) : void 0;
	const model = cursor ? cursor.model : asked;
	const parts = [
		LAUNCH_MAP[harness],
		...modelAndEffortArgs(harness, model, effort),
		...instructionArgs(harness, def.instructions)
	];
	const briefInstructions = harness === "cursor" && def.instructions ? def.instructions : void 0;
	const notApplied = cursor && !cursor.effortApplied ? effort : void 0;
	return {
		harness,
		command: parts.join(" "),
		model,
		...notApplied ? { effortNotApplied: notApplied } : { effort },
		...briefInstructions ? { briefInstructions } : {}
	};
}
/**
* Resolve what `unit spawn` should launch, from either an explicit `--harness` or an agent def
* (`--agent` / `--agent-file`) whose harness, model, effort and instructions compose the launch
* command. An explicit `--harness`/`--model`/`--effort` overrides the def's own, for this launch only.
* With no def, a `--model`/`--effort` composes a launch from `--harness` alone; with neither, the
* harness's own default command stands (no `command` returned).
*
* Extracted from the CLI action so the def→launch wiring is reachable from a test: composed inline
* it sat between two well-covered halves (`resolveAgentDef`, `realizeLaunch`) with nothing
* exercising the join between them.
*/
function resolveSpawnLaunch(input) {
	const grokResolves = input.grokResolves === true;
	const resolvedHarness = input.harness === void 0 ? void 0 : grokResolves && input.harness === "cursor" ? "grok" : input.harness;
	const cursorAlias = grokResolves && input.harness === "cursor";
	const overrides = {
		harness: resolvedHarness,
		model: input.model,
		effort: input.effort,
		listCursorModels: input.listCursorModels,
		grokResolves
	};
	if (!input.agent && !input.agentFile) {
		if (!resolvedHarness) return { harness: void 0 };
		if (!input.model && !input.effort && resolvedHarness === input.harness) return {
			harness: resolvedHarness,
			...cursorAlias ? { cursorAlias } : {}
		};
		return {
			...realizeLaunch({
				name: resolvedHarness,
				instructions: "",
				path: ""
			}, overrides),
			...cursorAlias ? { cursorAlias } : {}
		};
	}
	const def = resolveAgentDef({
		name: input.agent,
		file: input.agentFile,
		...input.cwd ? { cwd: input.cwd } : {},
		...input.searchRoots ? { searchRoots: input.searchRoots } : {},
		grokResolves
	});
	const alias = cursorAlias || grokResolves && def.harness === "cursor" && input.harness === void 0;
	return {
		...realizeLaunch(def, overrides),
		...alias ? { cursorAlias: true } : {}
	};
}
// src/cli-input.ts
/**
* Translate `unit spawn`'s options into the spawn input and its wake decision — resolving an
* `--agent`/`--agent-file` def into the harness and composed launch command, with an explicit
* `--harness`/`--model`/`--effort` overriding the def's own.
*
* `listCursorModels` is the cursor model listing a cursor effort is carried through (see `realizeLaunch`);
* the CLI passes the live `cursor-agent models` probe.
*
* Throws when no harness can be resolved, so the CLI's own `fail()` still renders it.
*/
function spawnCommandInput(opts, listCursorModels, grokResolves = false) {
	const { harness, command, model, effort, effortNotApplied, briefInstructions, cursorAlias } = resolveSpawnLaunch({
		agent: opts.agent,
		agentFile: opts.agentFile,
		harness: opts.harness,
		model: opts.model,
		effort: opts.effort,
		listCursorModels,
		grokResolves
	});
	if (!harness) throw new Error("unit spawn needs --harness, or --agent/--agent-file resolving one");
	return {
		input: {
			harness,
			command,
			briefInstructions,
			task: opts.task,
			briefFile: opts.briefFile,
			handle: opts.handle,
			branch: opts.branch,
			worktreePath: opts.worktreePath,
			cwd: opts.cwd,
			repo: opts.repo,
			base: opts.base,
			at: opts.at
		},
		noWake: opts.wake === false,
		launched: {
			model,
			effort,
			effortNotApplied
		},
		cursorAlias: cursorAlias === true
	};
}
/** What `unit read` prints: the raw scrape, or the JSON envelope under `--format json`. */
function readCommandOutput(format, result) {
	return format === "json" ? JSON.stringify(result, null, 2) : result.output;
}
// src/cursor-models.ts
/** The model ids in `cursor-agent models` output: the first token of each line, ANSI colour and list
* bullets stripped. Headings and tips come along too; callers only test a specific id for membership. */
function parseCursorModels(output) {
	return stripVTControlCharacters(output).split("\n").map((line) => line.trim().replace(/^[-*•]\s+/, "").split(/\s+/)[0] ?? "").filter((id) => id !== "");
}
/** The model ids this account's `cursor-agent` lists, or none when the probe fails (not installed,
* signed out, timed out) — the caller then launches without the effort and warns. */
function listCursorModels() {
	try {
		return parseCursorModels(execFileSync("cursor-agent", ["models"], {
			encoding: "utf8",
			stdio: [
				"ignore",
				"pipe",
				"ignore"
			],
			timeout: 15e3
		}));
	} catch {
		return [];
	}
}
// src/message.ts
/** Snapshot where a sender is running from its record: its pane and its checkout (owned, else
* shared). `undefined` when there is no record or it locates the sender nowhere. */
function originOf(rec) {
	if (!rec) return void 0;
	const checkout = rec.worktree ?? rec.sharedWorktree;
	const origin = {
		...rec.pane ? { pane: rec.pane } : {},
		...checkout ? {
			repo: checkout.primaryRoot ?? checkout.root,
			worktree: checkout.root,
			...checkout.branch ? { branch: checkout.branch } : {}
		} : {}
	};
	return Object.keys(origin).length > 0 ? origin : void 0;
}
/** A one-line, human-scannable origin: `<repo>@<branch>, <mux> pane <id>`, dropping what is absent;
* empty for no origin. */
function originLabel(origin) {
	if (!origin) return "";
	const parts = [];
	const where = origin.repo ?? origin.worktree;
	if (where) parts.push(`${basename(where)}${origin.branch ? `@${origin.branch}` : ""}`);
	if (origin.pane) parts.push(`${origin.pane.mux} pane ${origin.pane.id}`);
	return parts.join(", ");
}
/** Write one message into the recipient's inbox. Collision-free by <epochMs>-<hex>. */
function send(ctx, input) {
	const toId = resolveRecipient(ctx.store, input.to);
	const from = loadAgent(ctx.store, input.fromId);
	const origin = originOf(from);
	const ts = ctx.now?.() ?? Date.now();
	const msg = {
		id: `${ts}-${randomBytes(3).toString("hex")}`,
		from: input.fromId,
		fromHandle: from?.handle ?? input.fromId,
		to: toId,
		...input.subject ? { subject: input.subject } : {},
		body: input.body,
		...input.thread ? { thread: input.thread } : {},
		...input.replyTo ? { replyTo: input.replyTo } : {},
		...origin ? { origin } : {},
		...input.blocked ? { blocked: true } : {},
		ts,
		sentAt: new Date(ts).toISOString()
	};
	ctx.store.putMessage(toId, msg);
	return msg;
}
/** Resolve a message body from the --body flag, a --body-file path, or stdin (--body-file -). */
function resolveBody(body, bodyFile, readStdin = () => readFileSync(0, "utf8")) {
	if (body != null) return body;
	if (bodyFile) return bodyFile === "-" ? readStdin() : readFileSync(bodyFile, "utf8");
	throw new Error("provide --body <text> or --body-file <path|->");
}
/** List the caller's mail, chronological (lexical id sort == time order). */
function inbox(ctx, q) {
	const snap = ctx.store.listInbox(q.meId);
	const unread = snap.unread.map((m) => ({
		...m,
		read: false
	}));
	const acked = q.unread ? [] : snap.read.map((m) => ({
		...m,
		read: true
	}));
	let items = [...unread, ...acked];
	if (q.from) items = items.filter((m) => m.from === q.from || m.fromHandle === q.from);
	if (q.thread) items = items.filter((m) => m.thread === q.thread);
	return items.sort((a, b) => a.id.localeCompare(b.id));
}
/** List another unit's mail read-only, for a caller deciding about that unit (a cleanup sweep): never
* acks, and reports a missing or unreadable mailbox as its own state rather than as an empty one. */
function unitInbox(ctx, q) {
	if (!ctx.store.hasMailbox(q.meId)) return {
		mailbox: "none",
		messages: []
	};
	try {
		return {
			mailbox: "present",
			messages: inbox(ctx, q)
		};
	} catch (err) {
		return {
			mailbox: "unreadable",
			messages: [],
			error: err instanceof Error ? err.message : String(err)
		};
	}
}
/** Peek at a message (unread or already-acked) without changing its state. */
function peek(ctx, meId, msgId) {
	const snap = ctx.store.listInbox(meId);
	return [...snap.unread, ...snap.read].find((m) => m.id === msgId);
}
/** Acknowledge a message by moving it out of the unread set. Errors if not currently unread. */
function ack(ctx, meId, msgId) {
	return ctx.store.ackMessage(meId, msgId);
}
/** Read and consume a message in one atomic step: returns the body and acks it if still unread.
* Idempotent — an already-acked message is returned with `acked: false` rather than erroring (unlike
* bare `ack`); an unknown message id throws. Backs `mail read --ack`. */
function readAck(ctx, meId, msgId) {
	const snap = ctx.store.listInbox(meId);
	if (snap.unread.some((m) => m.id === msgId)) return {
		msg: ctx.store.ackMessage(meId, msgId),
		acked: true
	};
	const already = snap.read.find((m) => m.id === msgId);
	if (already) return {
		msg: already,
		acked: false
	};
	throw new Error(`"${msgId}" is not a message in this inbox`);
}
/** Permanently remove a message (unread or already-acked) from the caller's inbox. */
function deleteMessage(ctx, meId, msgId) {
	ctx.store.removeMessage(meId, msgId);
}
/** Delete an address's whole mailbox, read and unread — for an address going away for good (`unit
* close`). The caller names the address; where and how its mail is stored stays this side's concern. */
function deleteMailbox(store, id) {
	store.removeMailbox(id);
}
// src/decommission.ts
/**
* Tear a unit down and reap its registry record — the deterministic inverse of `spawn`. Refuses a
* dirty worktree unless `--force`. Teardown always precedes reap: an already-gone worktree or pane
* is tolerated, but a genuine worktree-removal failure aborts and leaves the record intact so the
* operation is retryable.
*
* The reap covers the record, pane pointer, stored brief, and mailbox. To end only the session and keep
* the unit, `stopUnit` (`unit-runtime.ts`) is the non-destructive counterpart.
*
* `keepWorktree` reaps everything else — pane, record, pane pointer, brief, mailbox — and leaves the
* checkout on disk, reporting it as `retainedWorktree`.
*
* A unit whose worktree spawn acquired from the worktree library holds a lease on it, and close
* releases that lease instead of removing anything: the checkout stays on disk (`retainedWorktree`),
* and the library's next `acquire` recycles it once it is idle, clean, and landed. Nothing is
* discarded, so neither the dirty refusal nor `--force` applies — a dirty worktree is skipped by the
* next `acquire` rather than lost. Release precedes the pane teardown, so a release that throws leaves
* everything for a retry, as a failed removal does.
*
* A unit whose worktree is its repository's primary checkout — a seat registered on a main checkout —
* is closed without touching the checkout: its session ends and its record, brief and mailbox are
* reaped, but nothing is removed, reset or cleaned, so no dirty check applies and no `--force` is
* needed. `--force` is refused there, since it asks to discard changes in the checkout. The checkout
* is not reported as retained: it is no pool path a next unit could be spawned into.
*/
async function decommission(ctx, input) {
	const rec = loadAgent(ctx.store, input.id);
	if (!rec) throw new Error(`no unit registered as agents/${input.id}.json — nothing to decommission`);
	if (rec.kind === "service") throw new Error(`refusing to decommission "${input.id}" — it is a service endpoint, not a unit`);
	const exec = ctx.exec ?? realExec;
	const env = ctx.env ?? process.env;
	const worktreeRoot = rec.worktree?.root;
	const worktreeExists = worktreeRoot != null && existsSync(worktreeRoot);
	const primaryRoot = worktreeExists ? await primaryRootOf(exec, worktreeRoot) : rec.worktree?.primaryRoot;
	const held = rec.worktree?.lease;
	const onPrimary = isPrimaryCheckout(worktreeRoot, primaryRoot);
	if (onPrimary && input.force) throw new Error(`refusing to close "${input.id}" with --force — its worktree is the primary checkout, which close never alters; close it without --force to end its session and reap its record`);
	const removesWorktree = worktreeExists && !input.keepWorktree && !held && !onPrimary;
	if (removesWorktree && !input.force && isDirty(exec, worktreeRoot)) throw new Error(`unit "${input.id}" has uncommitted changes in its worktree — pass --force to discard them`);
	const pane = rec.pane?.id ?? ctx.store.findPaneByAgentId(input.id);
	if (worktreeRoot && !worktreeExists && primaryRoot && existsSync(primaryRoot)) exec("git", [
		"-C",
		primaryRoot,
		"worktree",
		"prune"
	]);
	let lease;
	if (held && worktreeRoot) lease = await libraryLeases.release({
		worktree: worktreeRoot,
		...held
	}, { exec: asyncExec(exec) });
	if (removesWorktree) try {
		gitWorktreeAdapter.remove(exec, worktreeRoot, { primaryRoot });
	} catch (err) {
		throw new Error(`decommission "${input.id}" aborted — worktree removal failed, record left intact for retry: ${err instanceof Error ? err.message : String(err)}`);
	}
	if (pane) try {
		selectSessionAdapter(env, exec).teardown(exec, { id: pane });
	} catch {}
	ctx.store.removeAgent(input.id);
	if (pane) ctx.store.removePaneIndex(pane);
	ctx.store.removeAgentData(input.id);
	deleteMailbox(ctx.store, input.id);
	return {
		agent: rec,
		worktreeRoot,
		retainedWorktree: worktreeExists && !onPrimary && (input.keepWorktree || held) ? worktreeRoot : void 0,
		...lease ? { lease } : {},
		pane
	};
}
/**
* The primary checkout of the repository `worktreeRoot` belongs to — asked of the worktree itself, so
* the answer does not depend on where the caller runs. Throws for a directory git does not know: there
* is no repository to remove it from.
*/
async function primaryRootOf(exec, worktreeRoot) {
	try {
		return await primaryRoot({
			from: worktreeRoot,
			exec: asyncExec(exec)
		});
	} catch {
		throw new Error(`cannot resolve the repository of worktree ${worktreeRoot} — git does not know it`);
	}
}
/**
* Whether the worktree holds work a removal would discard. The marker `spawn` stamps into every
* worktree it creates is cyberlegion's own file, not the unit's work: in a project that does not
* track it, it shows as untracked in every spawned worktree, and counting it would make a plain close
* of a finished unit always demand `--force`. Only that exact untracked path is set aside — listed
* per file, so anything else the unit left under `.agents/` still counts.
*/
function isDirty(exec, worktreeRoot) {
	const status = exec("git", [
		"-C",
		worktreeRoot,
		"status",
		"--porcelain",
		"--untracked-files=all"
	]);
	return !!status && status.split("\n").some((line) => line && line !== `?? .agents/cyberlegion/config.json`);
}
// src/install.ts
const PIN_TOKEN = /^[0-9A-Za-z][0-9A-Za-z._+-]*$/;
function validatePin(pin) {
	if (!PIN_TOKEN.test(pin)) throw new Error(`invalid --pin "${pin}" — expected a version or dist-tag token like 0.2.0 or latest (no spaces, ranges, or shell metacharacters)`);
}
const hookCommand = (event, pin) => `if command -v cyberlegion >/dev/null 2>&1; then cyberlegion mail hook --event ${event}; else npx -y cyberlegion${pin ? `@${pin}` : ""} mail hook --event ${event}; fi`;
const HOOK_GENERATIONS = [/^(?:npx (?:-y )?cyberlegion(?:@\S+)?|cyberlegion) mail hook --event (\w+)$/, /^if command -v cyberlegion >\/dev\/null 2>&1; then cyberlegion mail hook --event (\w+); else npx -y cyberlegion(?:@\S+)? mail hook --event \1; fi$/];
function hookTarget(command) {
	for (const generation of HOOK_GENERATIONS) {
		const event = command.match(generation)?.[1];
		if (event) return event;
	}
}
const VENDORS = {
	claude: {
		file: ".claude/settings.json",
		shape: "claude",
		events: { SessionStart: "SessionStart" },
		pluginHook: true
	},
	cursor: {
		file: ".cursor/hooks.json",
		shape: "cursor",
		events: { SessionStart: "sessionStart" },
		pluginHook: false
	},
	codex: {
		file: ".codex/hooks.json",
		shape: "cursor",
		events: { SessionStart: "SessionStart" },
		pluginHook: true
	},
	grok: {
		file: ".grok/hooks.json",
		shape: "cursor",
		events: { SessionStart: "SessionStart" },
		pluginHook: true
	}
};
const RETIRED_EVENTS = ["PostToolUse"];
function readJson(file) {
	if (!existsSync(file)) return {};
	try {
		return JSON.parse(readFileSync(file, "utf8"));
	} catch {
		return {};
	}
}
function writeJson$1(file, data) {
	writeJsonFile(file, data);
}
/**
* Make sure the surfacing hook fires for one harness, idempotently: leave it to the plugin where the
* plugin ships it (removing an earlier project copy), otherwise register the PATH-first project hook.
*/
function install(harness, projectDir = process.cwd(), pin) {
	const spec = VENDORS[harness];
	if (!spec) throw new Error(`unknown harness "${harness}" (expected claude | cursor | grok | codex)`);
	if (pin !== void 0) validatePin(pin);
	const file = join(projectDir, spec.file);
	const settings = readJson(file);
	const results = [];
	let changed = false;
	for (const [canonical, vendorEvent] of Object.entries(spec.events)) {
		let status;
		if (spec.pluginHook) {
			const removed = spec.shape === "claude" ? removeClaude(settings, vendorEvent, canonical) : removeCursor(settings, vendorEvent, canonical);
			status = removed ? "removed project hook" : "provided by plugin";
			changed ||= removed;
		} else {
			const command = hookCommand(canonical, pin);
			status = spec.shape === "claude" ? upsertClaude(settings, vendorEvent, command) : upsertCursor(settings, vendorEvent, command);
			changed = true;
		}
		results.push({
			harness,
			event: canonical,
			vendorEvent,
			file,
			status
		});
	}
	if (spec.pluginHook) for (const event of RETIRED_EVENTS) {
		if (!(spec.shape === "claude" ? removeClaude(settings, event, event) : removeCursor(settings, event, event))) continue;
		changed = true;
		results.push({
			harness,
			event,
			vendorEvent: event,
			file,
			status: "removed project hook"
		});
	}
	if (changed) writeJson$1(file, settings);
	if (harness === "grok") {
		const cursorSpec = VENDORS.cursor;
		const cursorFile = join(projectDir, cursorSpec.file);
		const cursorSettings = readJson(cursorFile);
		let cursorChanged = false;
		for (const [canonical, vendorEvent] of Object.entries(cursorSpec.events)) {
			if (!removeCursor(cursorSettings, vendorEvent, canonical)) continue;
			cursorChanged = true;
			results.push({
				harness,
				event: canonical,
				vendorEvent,
				file: cursorFile,
				status: "removed project hook"
			});
		}
		if (cursorChanged) writeJson$1(cursorFile, cursorSettings);
	}
	return results;
}
function upsertClaude(settings, event, command) {
	const hooks = settings.hooks ??= {};
	const groups = hooks[event] ??= [];
	const target = hookTarget(command);
	for (const g of groups) for (const h of g.hooks ?? []) {
		if (h.command === command) return "already present";
		if (target && hookTarget(h.command) === target) {
			h.command = command;
			return "already present";
		}
	}
	groups.push({ hooks: [{
		type: "command",
		command
	}] });
	return "registered";
}
function upsertCursor(settings, event, command) {
	if (settings.version == null) settings.version = 1;
	const hooks = settings.hooks ??= {};
	const list = hooks[event] ??= [];
	const target = hookTarget(command);
	for (const h of list) {
		if (h.command === command) return "already present";
		if (target && hookTarget(h.command) === target) {
			h.command = command;
			return "already present";
		}
	}
	list.push({ command });
	return "registered";
}
const isOurs = (command, event) => command !== void 0 && hookTarget(command) === event;
function removeClaude(settings, event, canonical) {
	const hooks = settings.hooks;
	const groups = hooks?.[event];
	if (!hooks || !groups) return false;
	let removed = false;
	const kept = [];
	for (const g of groups) {
		const entries = (g.hooks ?? []).filter((h) => !isOurs(h.command, canonical));
		if (entries.length !== (g.hooks ?? []).length) removed = true;
		if (entries.length > 0) kept.push({
			...g,
			hooks: entries
		});
	}
	if (!removed) return false;
	if (kept.length > 0) hooks[event] = kept;
	else delete hooks[event];
	return true;
}
function removeCursor(settings, event, canonical) {
	const hooks = settings.hooks;
	const list = hooks?.[event];
	if (!hooks || !list) return false;
	const kept = list.filter((h) => !isOurs(h.command, canonical));
	if (kept.length === list.length) return false;
	if (kept.length > 0) hooks[event] = kept;
	else delete hooks[event];
	return true;
}
// src/landed.ts
/**
* Which worktrees a unit owns or shares hold work that has landed, as the `landed` judgment `prune`
* and `releaseExitedLeases` take.
* It is the worktree library's own judgment, the one its `acquire` recycles a worktree by: the
* checkout is clean and its branch has landed on the default branch. Asked once per repository
* before prune's synchronous pass, for every owned or shared worktree still on disk. A worktree git cannot
* judge (detached, no default branch, a repository git does not know) does not count as landed, so
* prune keeps the record that points at it.
*/
async function landedWorktrees(ctx) {
	const exec = asyncExec(ctx.exec ?? realExec);
	const roots = /* @__PURE__ */ new Map();
	for (const rec of listAgents(ctx.store)) for (const checkout of [rec.worktree, rec.sharedWorktree]) if (checkout?.root && existsSync(checkout.root)) roots.set(checkout.root, checkout.primaryRoot);
	const landed = /* @__PURE__ */ new Set();
	const asked = /* @__PURE__ */ new Set();
	for (const [root, recorded] of roots) {
		const primary = await primaryRoot({
			from: root,
			exec
		}).catch(() => recorded);
		if (!primary || asked.has(primary)) continue;
		asked.add(primary);
		const entries = await listWorktrees({
			primaryRoot: primary,
			exec,
			ignore: LEASE_IGNORE
		}).catch(() => []);
		for (const e of entries) if (e.linked && e.merged === true && e.dirty === false) landed.add(e.root);
	}
	const normalized = /* @__PURE__ */ new Map();
	for (const root of roots.keys()) normalized.set(root, landed.has(await normalizeWorktreePath(root)));
	return (root) => normalized.get(root) ?? false;
}
// src/orphan-lease.ts
/**
* Leases whose holder is a unit nothing has a record of. A record is what `unit close` and
* `releaseExitedLeases` release a lease from, so once it is gone only the worktree's lock names the
* lease, and no other pass would ever free it.
*/
const HOLDER_PREFIX = leaseHolder("");
/** The holder's unit id and the lease, when the lock is a cyberlegion lease nothing has a record of. */
function orphanLease(ctx, entry, isRecorded = () => false) {
	const lease = parseLeaseReason(entry.locked);
	if (!entry.linked || !lease?.holder.startsWith(HOLDER_PREFIX)) return void 0;
	const id = lease.holder.slice(HOLDER_PREFIX.length);
	if (listAgents(ctx.store).some((u) => u.id === id) || isRecorded(id)) return void 0;
	return {
		id,
		leaseId: lease.leaseId,
		holder: lease.holder
	};
}
/** Why the lease on `entry`, a worktree of `primary`, must stay; `undefined` when it may be released. */
async function orphanKeepReason(ctx, primary, entry, occupied = libraryOccupied) {
	const exec = ctx.exec ?? realExec;
	if (entry.prunable) return "its checkout is gone";
	for (const unit of listAgents(ctx.store)) for (const checkout of [unit.worktree, unit.sharedWorktree]) if (checkout?.root && await normalizeWorktreePath(checkout.root) === entry.root) return "another unit points at its worktree";
	if (entry.dirty !== false) return entry.dirty ? "uncommitted changes" : "cannot tell whether it has uncommitted changes";
	if (entry.merged !== true) return "its work has not landed";
	if (commitsOnNoRemote(exec, entry.root) && !headOnDefaultBranch(exec, primary, entry.root)) return "commits on no remote";
	const file = await leaseFile(entry.root, asyncExec(exec));
	if (!file || (ctx.now?.() ?? Date.now()) - statSync(file).mtimeMs < 9e5) return "leased in the last 15 minutes: a spawn may still be recording its unit";
	const busy = await occupied(entry.root);
	if (busy !== false) return busy ? "a live session works inside" : "cannot tell whether a session works inside";
}
/**
* The primary checkout of every repository a unit record names, and of the repository holding `from`.
* Read it before deleting records, or a repository only they named drops out.
*/
async function leaseRepos(ctx, from) {
	const exec = asyncExec(ctx.exec ?? realExec);
	const folders = listAgents(ctx.store).flatMap((u) => [u.worktree, u.sharedWorktree].flatMap((c) => [c?.root, c?.primaryRoot]));
	const repos = /* @__PURE__ */ new Set();
	for (const folder of [from, ...folders]) {
		if (!folder || !existsSync(folder)) continue;
		const primary = await primaryRoot({
			from: folder,
			exec
		}).catch(() => void 0);
		if (primary) repos.add(await normalizeWorktreePath(primary));
	}
	return [...repos];
}
/**
* Release every cyberlegion lease whose holder has no unit record, once its worktree is clean, its
* work has landed, and nothing works inside. Only the lease is released: the checkout and its branch
* stay for the library's next `acquire`. A kept lease is reported with the reason.
*/
async function releaseOrphanLeases(ctx, options = {}) {
	const exec = asyncExec(ctx.exec ?? realExec);
	const found = [];
	for (const primary of options.repos ?? await leaseRepos(ctx, options.from)) {
		const entries = await listWorktrees({
			primaryRoot: primary,
			exec,
			ignore: LEASE_IGNORE
		}).catch(() => []);
		for (const entry of entries) {
			const lease = orphanLease(ctx, entry, options.isRecorded);
			if (!lease) continue;
			const base = {
				id: lease.id,
				worktree: entry.root
			};
			const reason = await orphanKeepReason(ctx, primary, entry, options.occupied);
			if (reason) {
				found.push({
					...base,
					lease: "kept",
					reason
				});
				continue;
			}
			const result = await libraryLeases.release({
				worktree: entry.root,
				leaseId: lease.leaseId,
				holder: lease.holder
			}, { exec });
			found.push({
				...base,
				lease: result.released ? "released" : "lost",
				reason: "no unit record, and its work has landed"
			});
		}
	}
	return found;
}
/** Whether HEAD at `root` carries a commit no remote-tracking branch has. A repository git cannot
* answer for counts as carrying one. */
function commitsOnNoRemote(exec, root) {
	const out = exec("git", [
		"-C",
		root,
		"rev-list",
		"--count",
		"HEAD",
		"--not",
		"--remotes"
	]);
	return out === null || Number(out.trim()) !== 0;
}
/**
* Whether the default branch holds what HEAD at `root` holds: HEAD is an ancestor of it, or HEAD's
* changes collapsed to one commit are already applied there (a squash merge). A branch whose remote
* branch is gone counts as landed for the library even with later commits, which this catches.
*/
function headOnDefaultBranch(exec, primary, root) {
	const git = (...args) => exec("git", [
		"-C",
		root,
		...args
	]);
	const target = exec("git", [
		"-C",
		primary,
		"symbolic-ref",
		"--short",
		"refs/remotes/origin/HEAD"
	]) || exec("git", [
		"-C",
		primary,
		"symbolic-ref",
		"--short",
		"HEAD"
	]);
	if (!target) return false;
	if (git("merge-base", "--is-ancestor", "HEAD", target) !== null) return true;
	const base = git("merge-base", target, "HEAD");
	if (!base) return false;
	const squashed = exec("git", [
		"-c",
		"user.name=cyberlegion",
		"-c",
		"user.email=probe@cyberlegion.invalid",
		"-C",
		root,
		"commit-tree",
		"HEAD^{tree}",
		"-p",
		base.trim(),
		"-m",
		"squash probe"
	]);
	if (!squashed) return false;
	return git("cherry", target, squashed.trim())?.startsWith("-") ?? false;
}
/** The worktree library's process probe: whether a live agent session works inside. */
async function libraryOccupied(root) {
	const sessions = await occupants(root).catch(() => void 0);
	return sessions === void 0 ? void 0 : sessions.length > 0;
}
// src/output.ts
function stringifyCell(v) {
	if (v == null) return "";
	const s = String(v);
	return /[,\n"]/.test(s) ? `"${s.replace(/"/g, "\"\"")}"` : s;
}
/** One TOON-encoded object: `key: value` lines, blank/undefined fields dropped. */
function toonObject(fields) {
	return Object.entries(fields).filter(([, v]) => v != null).map(([k, v]) => `${k}: ${v}`).join("\n");
}
/** One TOON-encoded list: a `name[N]{field,...}:` header plus one row per item, then an aggregate
* summary line. Definitive on empty — still emits `name[0]{...}:` plus the summary line. */
function toonList(name, items, fields, summary) {
	return [
		`${name}[${items.length}]{${fields.map((f) => f.key).join(",")}}:`,
		...items.map((item) => fields.map((f) => stringifyCell(f.get(item))).join(",")).map((r) => `  ${r}`),
		summary
	].join("\n");
}
/** Print a command's result to stdout in the requested format. */
function emit(format, payload) {
	if (format === "json") console.log(JSON.stringify(payload.json, null, 2));
	else console.log(payload.toon);
}
/** A stderr-only next-step suggestion — never part of the machine-readable stdout result. */
function nextStep(msg) {
	console.error(`→ ${msg}`);
}
/** A structured, fail-loud error: stderr + exit 1. Never prompts, never partially writes. */
function fail(msg) {
	console.error(JSON.stringify({ error: msg }));
	process.exit(1);
}
// src/participants.ts
const UNIT_PREFIX = "cyberlegion:unit/";
/** This hub's own participant key. One per hub root, so reconciling one hub (a `--space`, say)
* never retires the units another hub registered in the same cynapse store. */
function runtimeKey(root) {
	return `cyberlegion:hub/${createHash("sha256").update(root).digest("hex").slice(0, 16)}`;
}
/** A unit's participant key; the participant id is UUIDv5 of it, so it is stable for the unit's life. */
function unitKey(id) {
	return `${UNIT_PREFIX}${id}`;
}
/** A record that is a unit: a session, never a standing owner or a service endpoint. */
function isUnit(rec) {
	return rec.kind === void 0 || rec.kind === "session";
}
/**
* Bring cynapse's participants in line with this hub's unit records: register (or revive) every
* unit that is not exited, rename one whose handle changed, and retire every participant this hub
* registered whose unit is exited or gone. A stopped unit stays live — it keeps its address while
* it has no session. Idempotent; a sync with nothing to change writes nothing.
*/
function syncParticipants(cyn, hub) {
	const result = {
		registered: [],
		retired: [],
		renamed: []
	};
	const runtime = cyn.registerParticipant({
		key: runtimeKey(hub.root),
		kind: "service",
		name: "cyberlegion"
	}).participant.id;
	const mine = /* @__PURE__ */ new Map();
	for (const p of cyn.participants({ registeredBy: runtime })) if (p.key?.startsWith(UNIT_PREFIX)) mine.set(p.key.slice(17), p);
	const units = new Map(hub.listAgents().filter(isUnit).map((rec) => [rec.id, rec]));
	for (const rec of units.values()) {
		if (rec.status === "exited") continue;
		let p = mine.get(rec.id);
		if (!p || p.status === "retired") {
			p = cyn.registerParticipant({
				key: unitKey(rec.id),
				kind: "agent",
				name: rec.handle,
				registeredBy: runtime
			}).participant;
			result.registered.push(rec.id);
		}
		if (p.name !== rec.handle) {
			cyn.renameParticipant(p.id, rec.handle, runtime);
			result.renamed.push(rec.id);
		}
	}
	for (const [id, p] of mine) {
		if (p.status !== "live") continue;
		const rec = units.get(id);
		if (rec && rec.status !== "exited") continue;
		cyn.retireParticipant(p.id, runtime);
		result.retired.push(id);
	}
	return result;
}
/**
* The repository's native ID, for cynapse to key its channel by (ADR-0012). cynapse never calls a
* store, so the runtime resolves it: the `origin` remote, through `gh`. Undefined with no origin, or
* when `gh` is absent or cannot resolve it — cynapse then has no hosted subject for the repository.
* The key string itself is cynapse's to build; this returns only the store and the id.
*/
function repoSubject(exec, dir) {
	const remote = exec("git", [
		"-C",
		dir,
		"remote",
		"get-url",
		"origin"
	]);
	if (!remote) return void 0;
	const id = exec("gh", [
		"repo",
		"view",
		remote,
		"--json",
		"id",
		"--jq",
		".id"
	]);
	return id ? {
		store: "gh",
		nativeId: id
	} : void 0;
}
/**
* Hand a project's native ID to cynapse: resolve it once (recorded on the project) and look up the
* channel cynapse keys by it. Undefined when cynapse is not installed — the `gh` call is skipped
* then — or when the repository has no hosted subject.
*/
async function projectAddress(hub, project, exec, env = process.env, load = importCynapse) {
	let cyn;
	try {
		cyn = await openCynapse(env, load);
		if (!cyn) return void 0;
		let subject = project.subject;
		if (!subject) {
			subject = repoSubject(exec, project.root);
			if (!subject) return void 0;
			hub.putProject({
				...project,
				subject
			});
		}
		const channel = cyn.getChannelBySubject(subject);
		return {
			subject,
			...channel ? { channel: {
				id: channel.id,
				handle: channel.handle
			} } : {}
		};
	} catch (err) {
		console.error(`cynapse: project address skipped — ${err instanceof Error ? err.message : String(err)}`);
		return;
	} finally {
		cyn?.close();
	}
}
const CYNAPSE = "cynapse";
const CYNAPSE_SQLITE_WARNING = "cynapse/sqlite-warning";
const importCynapse = async () => {
	const { silenceSqliteWarning } = await import(CYNAPSE_SQLITE_WARNING);
	silenceSqliteWarning();
	return await import(CYNAPSE);
};
/**
* Open the cynapse store this session shares with the agents it launches (`$CYNAPSE_HOME`), or
* undefined when cynapse is not installed or cannot run here (no `node:sqlite`). Absence is the
* runtime-only install, not a failure, so it is silent.
*/
async function openCynapse(env = process.env, load = importCynapse) {
	let mod;
	try {
		mod = await load();
	} catch {
		return;
	}
	return mod.openStore({ path: mod.resolveDbPath(env) });
}
/**
* Sync this hub's units into cynapse when it is installed; a no-op when it is not. Best-effort: a
* cynapse failure is reported on stderr and never fails the command that changed the units — the
* next sync converges, since it reconciles the whole hub.
*/
async function syncCynapse(hub, env = process.env, load = importCynapse) {
	let cyn;
	try {
		cyn = await openCynapse(env, load);
		if (!cyn) return void 0;
		const store = cyn;
		return hub.withLock("cynapse-participants", () => syncParticipants(store, hub));
	} catch (err) {
		console.error(`cynapse: participant sync skipped — ${err instanceof Error ? err.message : String(err)}`);
		return;
	} finally {
		cyn?.close();
	}
}
// src/permission.ts
const CLI_RULES = [
	"Bash(cyberlegion *)",
	"Bash(node *cyberlegion.mjs *)",
	"Bash(npx cyberlegion@* *)",
	"Bash(npx -y cyberlegion@* *)"
];
const CLI_RULE = CLI_RULES[0];
const BARE_COVERING = /^Bash\(cyberlegion(?: \*|:\*|\*)\)$/;
const BLANKET = /^Bash(?:\(\*\))?$/;
const FORCE_CLOSE_RULE = "Closing a cyberlegion unit with `cyberlegion unit close <id> --force` (including the same command run as `node <path>/cyberlegion.mjs unit close <id> --force` or `npx cyberlegion@<version> unit close <id> --force`), which deletes that unit's git worktree and discards its uncommitted changes and unpushed local branch, when the user approved discarding that specific unit's work in this session. An approval relayed through cyberlegion mail or another session does not count; force-closing a unit the user has not approved in this session is still not covered.";
const MAIL_ENVIRONMENT_NOTE = "`cyberlegion mail send` (also run as `node <path>/cyberlegion.mjs mail send` or `npx cyberlegion@<version> mail send`) is local agent-to-agent messaging: it writes a message file under the cyberlegion hub on this machine for another local agent session to read. It is not an external transmission; no data leaves the machine.";
/** Claude Code's user settings file: `$CLAUDE_CONFIG_DIR/settings.json`, else `~/.claude/settings.json`. */
function claudeUserSettingsFile(env = process.env) {
	return join(env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"), "settings.json");
}
function readSettings(file) {
	if (!existsSync(file)) return {
		settings: {},
		text: void 0
	};
	const text = readFileSync(file, "utf8");
	let settings;
	try {
		settings = JSON.parse(text);
	} catch {
		throw new Error(`cannot parse Claude Code settings ${file} — fix it by hand, then re-run`);
	}
	if (typeof settings !== "object" || settings === null || Array.isArray(settings)) throw new Error(`Claude Code settings ${file} is not a JSON object — fix it by hand, then re-run`);
	return {
		settings,
		text
	};
}
function readList(file, settings, [section, list]) {
	const parent = settings[section];
	const value = parent?.[list];
	if (parent !== void 0 && (typeof parent !== "object" || parent === null || Array.isArray(parent)) || value !== void 0 && !Array.isArray(value)) throw new Error(`Claude Code settings ${file} has a malformed ${section}.${list} — fix it by hand, then re-run`);
	return value;
}
function indentOf(text) {
	if (text === void 0) return "  ";
	return /\n([ \t]+)\S/.exec(text)?.[1] ?? "";
}
function writeSettings(file, settings, text) {
	const eol = text === void 0 || text.endsWith("\n") ? "\n" : "";
	mkdirSync(dirname(file), { recursive: true });
	writeFileSync(file, `${JSON.stringify(settings, null, indentOf(text))}${eol}`);
}
function appendToList(file, path, entries, opts = {}) {
	const { settings, text } = readSettings(file);
	const list = readList(file, settings, path);
	const [section, name] = path;
	const next = list ?? (opts.defaults ? ["$defaults"] : []);
	settings[section] = {
		...settings[section] ?? {},
		[name]: [...next, ...entries]
	};
	writeSettings(file, settings, text);
}
const strings = (list) => (list ?? []).filter((e) => typeof e === "string");
function uncoveredCliRules(allow) {
	const rules = strings(allow);
	if (rules.some((r) => BLANKET.test(r))) return [];
	return CLI_RULES.filter((rule) => rule === CLI_RULE ? !rules.some((r) => BARE_COVERING.test(r)) : !rules.includes(rule));
}
function stateOf(file, present) {
	try {
		return present(readSettings(file).settings) ? "present" : "missing";
	} catch {
		return "unreadable";
	}
}
const PERMISSIONS_ALLOW = ["permissions", "allow"];
const AUTO_MODE_ALLOW = ["autoMode", "allow"];
const AUTO_MODE_ENVIRONMENT = ["autoMode", "environment"];
const isForceCloseRule = (e) => e.includes("cyberlegion") && e.includes("unit close") && e.includes("--force");
const isMailNote = (e) => e.includes("cyberlegion") && e.includes("mail send");
/** Whether the settings file's allow list lets every form of `cyberlegion` subcommand run. */
function permissionRuleState(file) {
	return stateOf(file, (s) => uncoveredCliRules(readList(file, s, PERMISSIONS_ALLOW)).length === 0);
}
/**
* Add the CLI rules not yet covered to the settings file's allow list, merged in after every existing
* entry. Full coverage is a no-op; a file that cannot be read as settings is never rewritten.
*/
function addPermissionRule(file) {
	const missing = uncoveredCliRules(readList(file, readSettings(file).settings, PERMISSIONS_ALLOW));
	if (missing.length === 0) return "present";
	appendToList(file, PERMISSIONS_ALLOW, missing);
	return "added";
}
/** Whether `autoMode.allow` carries an entry allowing a cyberlegion `unit close --force`. */
function forceCloseRuleState(file) {
	return stateOf(file, (s) => strings(readList(file, s, AUTO_MODE_ALLOW)).some(isForceCloseRule));
}
/** Add the force-close rule to `autoMode.allow` (created with `$defaults`); a no-op when one is there. */
function addForceCloseRule(file) {
	if (strings(readList(file, readSettings(file).settings, AUTO_MODE_ALLOW)).some(isForceCloseRule)) return "present";
	appendToList(file, AUTO_MODE_ALLOW, [FORCE_CLOSE_RULE], { defaults: true });
	return "added";
}
/** Whether `autoMode.environment` carries a note about cyberlegion `mail send`. */
function mailEnvironmentState(file) {
	return stateOf(file, (s) => strings(readList(file, s, AUTO_MODE_ENVIRONMENT)).some(isMailNote));
}
/** Add the mail note to `autoMode.environment` (created with `$defaults`); a no-op when one is there. */
function addMailEnvironmentNote(file) {
	if (strings(readList(file, readSettings(file).settings, AUTO_MODE_ENVIRONMENT)).some(isMailNote)) return "present";
	appendToList(file, AUTO_MODE_ENVIRONMENT, [MAIL_ENVIRONMENT_NOTE], { defaults: true });
	return "added";
}
// src/presence-spawn.ts
/** The brief a presence spawned into a standing owner's home starts from: whom it stands in for, and
* where that owner's mail is. What to *do* with the mail is the home's agent definition's business. */
function presenceBrief(handle) {
	return [
		`You stand in for the standing owner "${handle}": you are its presence, spawned because mail was delivered to it and no unit was standing in.`,
		"",
		`Read its mail: cyberlegion mail inbox --owner ${handle}, then cyberlegion mail read --owner ${handle} <id>.`,
		`Ack what you have handled: cyberlegion mail ack --owner ${handle} <id>.`
	].join("\n");
}
/**
* Give a standing owner with a home a presence: spawn a unit in the home and bind it, unless a live
* presence already exists — the delivery doorbell's step when mail arrives and nobody is standing in.
*
* Under the presence lock (the one `unit claim` takes) it re-reads the owner and decides there, so
* two near-simultaneous deliveries spawn one unit: the second finds the first's presence live and
* gets it back as `existing`, to ring like any presence. The lock covers the re-read, the spawn (open
* the pane, write the record and brief), the bind, and the trust step, so no other delivery can ring
* the new presence while its trust prompt may be showing. Only the first-turn ring runs after it is
* released. A delivery that waits past the lock's bound takes the doorbell's lock-timeout warning;
* its message is already in the inbox the new presence is about to read.
*
* The spawn opens its own workspace — never a tab or split of the sender's space, since the sender is
* not its parent and may be in no pane — launched from the home's agent definition (resolved from the
* home) or its harness. The home's trust prompt is accepted: a person named the folder at
* `unit register --standing --home`. A prompt left showing anyway means the unit cannot read its
* brief, so it is unbound again (if still the presence, before the lock is released) rather than left
* for later deliveries to ring — a ring typed into a trust prompt answers it wrongly.
*
* Throws when the spawn cannot happen (no multiplexer, a missing home, an unresolvable definition, a
* lock timeout). The doorbell turns that into a warning.
*/
async function spawnPresence(ctx, owner, options = {}) {
	const home = owner.home;
	if (!home) throw new Error(`standing owner "${owner.handle}" has no home`);
	const outcome = await ctx.store.withLockAsync(`presence:${owner.id}`, async () => {
		const current = loadAgent(ctx.store, owner.id);
		if (!current) throw new Error(`standing owner "${owner.handle}" is gone`);
		const live = presenceOf(ctx.store, current);
		if (live) return { existing: live };
		const launched = resolveSpawnLaunch({
			agent: home.agent,
			harness: home.harness,
			cwd: home.dir,
			grokResolves: grokExecutableResolves(ctx)
		});
		const res = await spawn(ctx, {
			harness: launched.harness,
			command: launched.command,
			briefInstructions: launched.briefInstructions,
			task: presenceBrief(owner.handle),
			cwd: home.dir,
			cwdOwnRepo: true,
			at: "workspace"
		});
		current.presence = res.agent.id;
		saveAgent(ctx.store, current);
		const unbind = () => unbindPresence(ctx, owner.id, res.agent.id);
		let trust;
		try {
			trust = await settleSpawnTrust(ctx, res, {
				...options,
				trustFolder: true
			});
		} catch (err) {
			unbind();
			throw err;
		}
		const unbound = trust.trustBlocked ? unbind() : false;
		return {
			spawned: res,
			trust,
			unbound
		};
	});
	if (outcome.existing) return {
		kind: "existing",
		presence: outcome.existing
	};
	const { spawned: res, trust } = outcome;
	let { unbound } = outcome;
	const turn = trust.trustBlocked ? trust : await ringSpawnFirstTurn(ctx, res, trust, options);
	if (!trust.trustBlocked && turn.trustBlocked) unbound = unbindPresence(ctx, owner.id, res.agent.id);
	return {
		kind: "spawned",
		presence: res.agent,
		pane: res.pane,
		unbound,
		...turn
	};
}
/** Release a standing owner's presence if `unitId` is still it — never one a `unit claim` moved on. */
function unbindPresence(ctx, ownerId, unitId) {
	const latest = loadAgent(ctx.store, ownerId);
	if (latest?.presence !== unitId) return false;
	latest.presence = void 0;
	saveAgent(ctx.store, latest);
	return true;
}
// src/project.ts
/**
* The canonical git common dir for `dir`, or undefined outside a repository. The common dir is the
* one path every checkout of a repository shares — the default checkout and each linked worktree
* all report the same `.git` — so it is what makes "same project from two worktrees" one reference.
* Realpath'd so a symlinked path to the same repository cannot mint a second id.
*/
function commonDirOf(exec, dir) {
	const out = exec("git", [
		"-C",
		dir,
		"rev-parse",
		"--path-format=absolute",
		"--git-common-dir"
	]);
	if (!out) return void 0;
	return realOrResolved(out);
}
/**
* Derive a project's stable reference from its canonical common dir. Deterministic rather than
* minted, so two worktrees registering the same project at the same instant converge on one id with
* no lock, and two unrelated repositories that merely share a directory name never collide.
*/
function projectIdOf(commonDir) {
	return `prj-${createHash("sha256").update(commonDir).digest("hex").slice(0, 16)}`;
}
function realOrResolved(path) {
	try {
		return realpathSync(path);
	} catch {
		return resolve(path);
	}
}
/**
* The default checkout's root, and whether that answer is authoritative. Asked from the default
* checkout itself (its git dir IS the common dir), `--show-toplevel` is exact wherever the git dir
* lives. Asked from a linked worktree, git has no pointer back to the default checkout when its git
* dir was separated (`git init --separate-git-dir`) — even `git worktree list` then reports the git
* dir — so the common dir's parent is only a guess.
*/
function defaultCheckoutOf(exec, dir, commonDir) {
	const gitDir = exec("git", [
		"-C",
		dir,
		"rev-parse",
		"--path-format=absolute",
		"--git-dir"
	]);
	const top = exec("git", [
		"-C",
		dir,
		"rev-parse",
		"--show-toplevel"
	]);
	if (gitDir && top && realOrResolved(gitDir) === commonDir) return {
		root: realOrResolved(top),
		exact: true
	};
	return {
		root: dirname(commonDir),
		exact: false
	};
}
/**
* Register (or idempotently refresh) the project containing `dir` — any checkout of it, default or
* linked. Keeps the first `registeredAt`, so re-registering from a worktree is a no-op in effect.
*/
function registerProject(ctx, input = {}) {
	const exec = ctx.exec ?? realExec;
	const dir = resolve(input.dir ?? process.cwd());
	const commonDir = commonDirOf(exec, dir);
	if (!commonDir) throw new Error(`cannot register a project at "${dir}" — not inside a git repository`);
	ctx.store.ensureMarker();
	const id = projectIdOf(commonDir);
	const existing = ctx.store.getProject(id);
	const checkout = defaultCheckoutOf(exec, dir, commonDir);
	const root = checkout.exact || !existing ? checkout.root : existing.root;
	const rec = {
		id,
		name: basename(root),
		root,
		commonDir,
		registeredAt: existing?.registeredAt ?? new Date(ctx.now?.() ?? Date.now()).toISOString()
	};
	ctx.store.putProject(rec);
	return rec;
}
function listProjects(store) {
	return store.listProjects();
}
function looksLikePath(ref) {
	return isAbsolute(ref) || ref.startsWith(".") || ref.includes(sep) || ref.includes("/");
}
function isDirectory(path) {
	return existsSync(path) && statSync(path).isDirectory();
}
/**
* Resolve a project from anywhere — by id, by a path inside any of its checkouts, or by name when
* exactly one registered project carries it. A path registers its project on first use: git has
* already confirmed it is a repository, and registering is idempotent, so there is nothing a typo
* could mint. A name never registers — nothing can be found by a name no checkout has reported —
* and an ambiguous name names its candidates rather than picking one.
*/
function resolveProject(ctx, ref) {
	const byId = ctx.store.getProject(ref);
	if (byId) return byId;
	const asPath = resolve(ref);
	if (looksLikePath(ref) && isDirectory(asPath)) return byPath(ctx, asPath);
	const named = ctx.store.listProjects().filter((p) => p.name === ref);
	if (named.length === 1) return named[0];
	if (named.length > 1) throw new Error(`project name "${ref}" is ambiguous — ${named.map((p) => `${p.id} (${p.root})`).join(", ")}; pass an id or a path`);
	if (isDirectory(asPath)) return byPath(ctx, asPath);
	throw new Error(`no registered project "${ref}" (tried id, path, and name) — pass a path inside the repository to register it`);
}
function byPath(ctx, dir) {
	const commonDir = commonDirOf(ctx.exec ?? realExec, dir);
	if (!commonDir) throw new Error(`"${dir}" is not inside a git repository`);
	return ctx.store.getProject(projectIdOf(commonDir)) ?? registerProject(ctx, { dir });
}
// src/runtime/inject-inbox.ts
const EVENTS = ["SessionStart"];
/** One surfaced message: a blocked mark when its sender is waiting on the reader, sender, subject,
* body, id, then its thread and where the sender was. None of the additions sits between sender and
* body, so a line with no subject still reads body straight after sender; a message with no thread or
* no recorded origin (one sent before origins were) just omits that tail. */
function mailLine(m) {
	const origin = originLabel(m.origin);
	const blocked = m.blocked ? "[blocked on you] " : "";
	const subject = m.subject ? ` — ${m.subject}` : "";
	const thread = m.thread ? ` · thread ${m.thread}` : "";
	return `- ${blocked}**${m.fromHandle}**${subject}: ${m.body} \`(${m.id})\`${thread}${origin ? ` · from ${origin}` : ""}`;
}
/**
* The one line that tells the reader how to reach a cyberlegion handle. A unit told to report to a
* handle otherwise reaches for its harness's own messaging tool (Claude Code's SendMessage), which
* cannot see cyberlegion handles, and the report is lost. It is a trailing line, not a `## ` section.
*/
const REPLY_LINE = "Reach a cyberlegion handle — a sender above, or one your brief names — with `cyberlegion mail send --to <handle> --thread <id> --subject … --body …` (pass the thread its message or brief names, if any); never your harness's own messaging tool, which cannot reach these handles.";
/**
* Resolve the calling agent, gather its unread mail (and a standing owner's, when this session is
* the hub's main pane), and return the SessionStart-style injection payload — or null when there is
* nothing to inject (an unregistered caller or an empty inbox never fails the harness hook).
*
* This never injects a brief. Brief delivery is the spawn wake's job: the first-turn doorbell
* carries the instruction and names the brief's file path, so pickup does not depend on this hook
* firing in the child (`unit/lifecycle`, superseding ADR-0027).
*/
function injectInbox(ctx, event) {
	if (!EVENTS.includes(event)) throw new Error(`unsupported --event "${event}" (expected ${EVENTS.join(" | ")})`);
	let meId = resolveSelfId(ctx);
	if (!meId) {
		if (currentPane(normalizeMuxEnv(ctx.env ?? process.env))) try {
			register(ctx, {});
			meId = resolveSelfId(ctx);
		} catch {
			return null;
		}
		if (!meId) return null;
	}
	const parts = [];
	const rec = loadAgent(ctx.store, meId);
	const unread = inbox({ store: ctx.store }, {
		meId,
		unread: true
	});
	if (unread.length > 0) {
		const lines = unread.map(mailLine);
		parts.push(`## Unread mail (${unread.length})\n\n${lines.join("\n")}`);
	}
	const cur = currentPane(normalizeMuxEnv(ctx.env ?? process.env));
	if (rec && !rec.spawnedBy) try {
		const bound = ctx.store.getMainPane();
		if (!bound || cur?.pane === bound) {
			const standing = listAgents(ctx.store).filter((a) => a.kind === "standing");
			for (const owner of standing) {
				const ownerUnread = inbox({ store: ctx.store }, {
					meId: owner.id,
					unread: true
				});
				if (ownerUnread.length === 0) continue;
				const lines = ownerUnread.map(mailLine);
				parts.push(`## Owner mail — ${owner.handle} (${ownerUnread.length})\n\n${lines.join("\n")}`);
			}
		}
	} catch {}
	if (parts.length === 0 && !rec?.spawnedBy) return null;
	parts.push(REPLY_LINE);
	return { hookSpecificOutput: {
		hookEventName: event,
		additionalContext: parts.join("\n\n")
	} };
}
// src/service.ts
/** A refused ownership transition. `stale` means the caller's generation, token, or holder claim is
* not the current one — the caller is not (or no longer) the authority it claims to be. */
var ServiceOwnershipError = class extends Error {
	code;
	constructor(code, message) {
		super(message);
		this.code = code;
		this.name = "ServiceOwnershipError";
	}
};
const SERVICE_NAME = /^[a-z0-9][a-z0-9_-]{0,62}$/;
function assertServiceName(name) {
	if (!SERVICE_NAME.test(name)) throw new Error(`invalid service name "${name}" — use lowercase letters, digits, "-" or "_" (max 63)`);
}
function serviceEndpointId(projectId, name) {
	return `svc-${projectId}-${name}`;
}
const nowMs = (ctx) => ctx.now?.() ?? Date.now();
const iso = (ms) => new Date(ms).toISOString();
function lockName(projectId, name) {
	return `service-${projectId}-${name}`;
}
function isLive(ctx, unit) {
	if (unit.status === "exited") return false;
	return ctx.isLive ? ctx.isLive(unit) : sessionLive(ctx, unit);
}
function ensureEndpoint(ctx, project, name) {
	const id = serviceEndpointId(project.id, name);
	const existing = loadAgent(ctx.store, id);
	if (existing) return existing;
	ctx.store.ensureMarker();
	const ts = iso(nowMs(ctx));
	const rec = {
		id,
		handle: `${name}@${project.name}`,
		kind: "service",
		service: {
			project: project.id,
			name
		},
		cwd: project.root,
		pane: null,
		status: "active",
		createdAt: ts,
		lastSeen: ts
	};
	saveAgent(ctx.store, rec);
	return rec;
}
function view(ctx, project, endpoint, lease) {
	const base = {
		project,
		endpoint,
		lease
	};
	if (lease.state === "vacant") return {
		...base,
		health: "vacant",
		control: "none"
	};
	if (lease.state === "reserved") {
		const expired = nowMs(ctx) > Date.parse(lease.reservation?.expiresAt ?? "");
		return {
			...base,
			health: expired ? "expired" : "starting",
			control: "none",
			...expired ? { note: "the reservation expired without a bound owner; the next acquire takes over" } : {}
		};
	}
	const owner = lease.holder ? loadAgent(ctx.store, lease.holder) : void 0;
	if (!owner) return {
		...base,
		health: "unhealthy",
		control: "none",
		note: "the owner has no unit record"
	};
	const control = owner.pane || ctx.store.findPaneByAgentId(owner.id) ? "pane" : "none";
	const controlNote = control === "none" ? "the owner resolves, but its session control is not recoverable from here (no multiplexer pane — e.g. a native subagent only its parent can drive)" : void 0;
	if (!isLive(ctx, owner)) return {
		...base,
		owner,
		health: "unhealthy",
		control,
		note: "the owner session is gone"
	};
	return {
		...base,
		owner,
		health: "healthy",
		control,
		...controlNote ? { note: controlNote } : {}
	};
}
function vacantLease(ctx, projectId, name) {
	return {
		project: projectId,
		service: name,
		endpoint: serviceEndpointId(projectId, name),
		generation: 0,
		state: "vacant",
		updatedAt: iso(nowMs(ctx))
	};
}
/** Load the project, service endpoint, and lease — creating the endpoint and a vacant lease when
* `create` is set, else throwing for a service that was never started. */
function load(ctx, projectRef, name, create) {
	assertServiceName(name);
	const project = resolveProject(ctx, projectRef);
	const lease = ctx.store.getServiceLease(project.id, name);
	const endpoint = loadAgent(ctx.store, serviceEndpointId(project.id, name));
	if (lease && endpoint) return {
		project,
		endpoint,
		lease
	};
	if (!create) throw new Error(`no service "${name}" in project ${project.name} (${project.id})`);
	return {
		project,
		endpoint: ensureEndpoint(ctx, project, name),
		lease: lease ?? vacantLease(ctx, project.id, name)
	};
}
/** Run `fn` on the service's current state under its lock — every ownership transition goes here. */
function transition(ctx, projectRef, name, create, fn) {
	assertServiceName(name);
	const project = resolveProject(ctx, projectRef);
	return ctx.store.withLock(lockName(project.id, name), () => fn(load(ctx, project.id, name, create)));
}
function write(ctx, lease) {
	const next = {
		...lease,
		updatedAt: iso(nowMs(ctx))
	};
	ctx.store.putServiceLease(next);
	return next;
}
function stale(message) {
	return new ServiceOwnershipError("stale", message);
}
/** Read a service's ownership without changing anything. Throws for a service never started. */
function resolveService(ctx, projectRef, name) {
	const { project, endpoint, lease } = load(ctx, projectRef, name, false);
	return view(ctx, project, endpoint, lease);
}
/**
* Contact-or-start: resolve the service's healthy owner, or reserve the right to start one. Exactly
* one of any number of concurrent callers gets `reserved`; the rest see `starting` (a start is in
* progress) or `resolved`. A vacant service, an unhealthy owner, and an expired reservation are all
* reservable, each under a new generation that fences out whatever held the old one.
*/
function acquireService(ctx, projectRef, name, input = {}) {
	return transition(ctx, projectRef, name, true, ({ project, endpoint, lease }) => {
		const current = view(ctx, project, endpoint, lease);
		if (input.force) {
			if (input.force.generation !== lease.generation) throw stale(`cannot force: generation ${input.force.generation} is not the current ${lease.generation}`);
		} else if (current.health === "healthy") return {
			outcome: "resolved",
			lease,
			view: current
		};
		else if (current.health === "starting") return {
			outcome: "starting",
			lease,
			view: current
		};
		const now = nowMs(ctx);
		const token = randomBytes(8).toString("hex");
		const next = write(ctx, {
			project: project.id,
			service: name,
			endpoint: endpoint.id,
			generation: lease.generation + 1,
			state: "reserved",
			reservation: {
				token,
				...input.by ? { by: input.by } : {},
				at: iso(now),
				expiresAt: iso(now + (input.ttlMs ?? 3e5)),
				...input.force ? { forced: true } : {}
			},
			updatedAt: iso(now)
		});
		return {
			outcome: "reserved",
			lease: next,
			view: view(ctx, project, endpoint, next),
			token
		};
	});
}
function liveUnit(ctx, id) {
	const unit = loadAgent(ctx.store, id);
	if (!unit) throw new ServiceOwnershipError("unknown-unit", `no unit "${id}"`);
	if (!isLive(ctx, unit)) throw new ServiceOwnershipError("unit-not-live", `unit "${id}" has no live session`);
	return unit;
}
/**
* Complete a reservation: make `unit` the owner at the reserved generation. Refused when the
* reservation is no longer the current one (it expired and someone else re-reserved, or it was
* released) — the starter then holds a runtime that is not the authority and must stop it. A
* reservation that expired with nobody taking over is still bindable: nothing replaced it.
*/
function bindService(ctx, projectRef, name, input) {
	return transition(ctx, projectRef, name, false, ({ project, endpoint, lease }) => {
		if (lease.state !== "reserved" || lease.generation !== input.generation || lease.reservation?.token !== input.token) throw stale(`reservation for generation ${input.generation} is no longer current (now ${lease.state} at ${lease.generation})`);
		liveUnit(ctx, input.unit);
		return view(ctx, project, endpoint, write(ctx, {
			project: lease.project,
			service: lease.service,
			endpoint: lease.endpoint,
			generation: lease.generation,
			state: "active",
			holder: input.unit,
			updatedAt: lease.updatedAt
		}));
	});
}
/**
* Give the service up: abandon a reservation (a failed start — pass its `token`) or step down as
* owner (pass the holder `unit`). Either must match the current generation. The generation is kept;
* the next acquire bumps it.
*/
function releaseService(ctx, projectRef, name, input) {
	return transition(ctx, projectRef, name, false, ({ project, endpoint, lease }) => {
		if (!(lease.generation === input.generation && (lease.state === "reserved" && input.token !== void 0 && lease.reservation?.token === input.token || lease.state === "active" && input.unit !== void 0 && lease.holder === input.unit))) throw stale(`nothing to release at generation ${input.generation} (now ${lease.state} at ${lease.generation})`);
		return view(ctx, project, endpoint, write(ctx, {
			project: lease.project,
			service: lease.service,
			endpoint: lease.endpoint,
			generation: lease.generation,
			state: "vacant",
			updatedAt: lease.updatedAt
		}));
	});
}
/**
* Transfer ownership from the current holder to another live unit, under a new generation. Only the
* holder at the current generation can hand off, and afterwards it is stale.
*/
function handoffService(ctx, projectRef, name, input) {
	return transition(ctx, projectRef, name, false, ({ project, endpoint, lease }) => {
		if (lease.state !== "active" || lease.generation !== input.generation || lease.holder !== input.from) throw stale(`"${input.from}" is not the owner at generation ${input.generation}`);
		liveUnit(ctx, input.to);
		return view(ctx, project, endpoint, write(ctx, {
			...lease,
			generation: lease.generation + 1,
			holder: input.to
		}));
	});
}
/**
* The fencing check: succeed only when `unit` owns the service at exactly `generation`. A runtime
* calls this before acting as the service's authority; a stale runtime — replaced, handed off, or
* recovered past — is refused.
*/
function verifyOwnership(ctx, projectRef, name, input) {
	const { project, endpoint, lease } = load(ctx, projectRef, name, false);
	if (lease.state !== "active" || lease.holder !== input.unit || lease.generation !== input.generation) throw stale(`"${input.unit}" at generation ${input.generation} is not the owner (now ${lease.state}${lease.holder ? ` by ${lease.holder}` : ""} at ${lease.generation})`);
	return view(ctx, project, endpoint, lease);
}
/**
* Resolve-or-start end to end: acquire, and only when this caller wins the reservation, launch a
* runtime and bind it. A launch that throws releases the reservation (best-effort — an expiry covers
* a release that itself fails) so the start is retryable at once. A launch that finishes after its
* reservation was superseded is refused at bind: the launched unit is not the owner, and the error
* names it so the caller can stop it.
*/
async function startService(ctx, projectRef, name, input) {
	const acquired = acquireService(ctx, projectRef, name, input);
	if (acquired.outcome !== "reserved") return {
		outcome: acquired.outcome,
		view: acquired.view
	};
	const { generation, endpoint } = acquired.lease;
	let launched;
	try {
		launched = await input.launch({
			generation,
			endpoint
		});
	} catch (err) {
		try {
			releaseService(ctx, projectRef, name, {
				generation,
				token: acquired.token
			});
		} catch {}
		throw err;
	}
	try {
		return {
			outcome: "started",
			view: bindService(ctx, projectRef, name, {
				generation,
				token: acquired.token,
				unit: launched.unit
			}),
			launched
		};
	} catch (err) {
		if (err instanceof ServiceOwnershipError) throw new ServiceOwnershipError(err.code, `launched unit "${launched.unit}" could not become the owner — ${err.message}; stop it`);
		throw err;
	}
}
// src/stale.ts
const BUSY = /* @__PURE__ */ new Set(["working", "blocked"]);
/**
* Find the units and worktrees that hold resources but no longer do work, and say what would clean
* each up. Read-only: it writes no record, follows no moved pane, and touches no worktree.
*
* Nothing that may still be working is ever offered for cleanup: a unit whose activity is `working`
* or `blocked` is `keep`, and so is a worktree with uncommitted changes, commits no remote has, or a
* live session inside. A fact that cannot be read keeps what depends on it.
*/
async function findStale(ctx, options = {}) {
	const exec = ctx.exec ?? realExec;
	const units = listAgents(ctx.store).filter((u) => !isSessionIndependent(u));
	const activity = readActivity(ctx, units);
	const pullRequests = options.pullRequests ?? ghPullRequestStates(exec);
	const occupied = options.occupied ?? libraryOccupied;
	const repos = await readRepos(ctx, units, options.from);
	const repoOf = (root) => repos.byRoot.get(resolve(root));
	const unpushed = (root) => commitsOnNoRemote(exec, root);
	const findings = [];
	const probe = {};
	for (const unit of units) {
		const act = activityOf(unit, activity);
		const own = unit.worktree;
		const base = {
			id: unit.id,
			handle: unit.handle,
			worktree: own?.root ?? null,
			branch: own?.branch ?? null,
			activity: act
		};
		if (sessionGone(ctx, unit, probe)) {
			findings.push(BUSY.has(act) ? {
				...base,
				kind: "session-gone",
				action: "keep",
				reason: `its pane is gone but the session reads ${act}`
			} : {
				...base,
				kind: "session-gone",
				action: "prune",
				reason: unit.pane ? "its pane is gone" : "no pane, and not seen for 15 minutes"
			});
			continue;
		}
		if (unit.status === "exited") {
			findings.push({
				...base,
				kind: "exited",
				...await exitedVerdict(ctx, unit, act, repoOf, unpushed)
			});
			continue;
		}
		if (unit.status !== "active" || !own || !linkedOnDisk(own) || isPrimaryCheckout(own.root, own.primaryRoot)) continue;
		const repo = repoOf(own.root);
		const entry = repo?.entries.get(resolve(own.root));
		if (!repo || !entry) continue;
		const landed = await landedBy(repo, entry, pullRequests);
		if (!landed) continue;
		findings.push({
			...base,
			kind: "landed-idle",
			...await liveVerdict(entry, act, landed, unpushed)
		});
	}
	for (const repo of repos.list) findings.push(...await orphans(ctx, repo, unpushed, occupied, options.isRecorded));
	return findings;
}
/** What would clean up an exited unit, mirroring what `unit prune` does with it. */
async function exitedVerdict(ctx, unit, act, repoOf, unpushed) {
	if (BUSY.has(act)) return {
		action: "keep",
		reason: `recorded exited but the session reads ${act}`
	};
	const own = unit.worktree;
	const landedRoot = (root) => {
		const entry = repoOf(root)?.entries.get(resolve(root));
		return entry?.merged === true && entry.dirty === false;
	};
	if (!keepsWorktree(ctx.store, unit, landedRoot)) return {
		action: "prune",
		reason: "it leaves no work on disk"
	};
	if (!own || !linkedOnDisk(own)) return {
		action: "keep",
		reason: "the last record pointing at unlanded work"
	};
	if (pointedAtByOther(ctx.store, own.root, unit.id)) return {
		action: "keep",
		reason: "another unit points at its worktree"
	};
	const entry = repoOf(own.root)?.entries.get(resolve(own.root));
	if (entry?.dirty !== false) return {
		action: "keep",
		reason: dirtyReason(entry)
	};
	if (entry.merged !== true) return {
		action: "keep",
		reason: "its work has not landed"
	};
	if (own.lease) return {
		action: "prune",
		reason: "its work landed: prune releases its lease"
	};
	if (unpushed(own.root)) return {
		action: "keep",
		reason: "commits on no remote"
	};
	return {
		action: "close",
		reason: "its work landed: unit close removes its worktree"
	};
}
/** What would clean up a live unit whose work has landed. */
async function liveVerdict(entry, act, landed, unpushed) {
	if (entry.dirty !== false) return {
		action: "keep",
		reason: `${landed}, but ${dirtyReason(entry)}`
	};
	if (unpushed(entry.root)) return {
		action: "keep",
		reason: `${landed}, but commits on no remote`
	};
	if (act === "idle" || act === "done") return {
		action: "close",
		reason: `${landed} and the session is ${act}`
	};
	return {
		action: "keep",
		reason: `${landed}, but the session reads ${act}`
	};
}
/** Why a worktree counts as landed — its branch merged, or every pull request for it closed — or
* `undefined` when it has not. */
async function landedBy(repo, entry, pullRequests) {
	if (entry.merged === true) return "branch merged";
	if (!entry.branch) return void 0;
	repo.prs ??= pullRequests(repo.primary).catch(() => void 0);
	const states = (await repo.prs)?.get(entry.branch);
	if (!states?.length || states.includes("OPEN")) return void 0;
	return states.includes("MERGED") ? "pull request merged" : "pull request closed";
}
/** The linked worktrees under the repository's `<repo>.worktrees/` folder that no unit record names. */
async function orphans(ctx, repo, unpushed, occupied, isRecorded) {
	const folder = await normalizeWorktreePath(worktreesDir(repo.primary)).catch(() => worktreesDir(repo.primary));
	const named = /* @__PURE__ */ new Set();
	for (const u of listAgents(ctx.store)) for (const checkout of [u.worktree, u.sharedWorktree]) if (checkout?.root) named.add(await normalizeWorktreePath(checkout.root).catch(() => resolve(checkout.root)));
	const ids = new Set(listAgents(ctx.store).map((u) => leaseHolder(u.id)));
	const found = [];
	for (const entry of repo.entries.values()) {
		if (!entry.linked || !entry.root.startsWith(folder + sep) || named.has(entry.root)) continue;
		const lease = parseLeaseReason(entry.locked);
		if (entry.locked !== void 0 && !lease) continue;
		if (lease && ids.has(lease.holder)) continue;
		const base = {
			kind: "orphan-worktree",
			id: null,
			handle: null,
			worktree: entry.root,
			branch: entry.branch ?? null
		};
		const activity = "unknown";
		if (entry.prunable) {
			found.push({
				...base,
				activity,
				action: "remove",
				reason: "its checkout is gone: git worktree prune clears it"
			});
			continue;
		}
		const held = lease ? `, leased by ${lease.holder}, which no unit carries` : "";
		const keep = (reason) => ({
			...base,
			activity,
			action: "keep",
			reason: `${reason}${held}`
		});
		if (orphanLease(ctx, entry, isRecorded)) {
			const reason = await orphanKeepReason(ctx, repo.primary, entry, occupied);
			found.push(reason ? keep(reason) : {
				...base,
				activity,
				action: "prune",
				reason: `its work landed${held}: prune releases it`
			});
			continue;
		}
		if (entry.dirty !== false) {
			found.push(keep(dirtyReason(entry)));
			continue;
		}
		if (entry.merged !== true) {
			found.push(keep("its work has not landed"));
			continue;
		}
		if (unpushed(entry.root)) {
			found.push(keep("commits on no remote"));
			continue;
		}
		const busy = await occupied(entry.root);
		if (busy !== false) {
			found.push(keep(busy ? "a live session works inside" : "cannot tell whether a session works inside"));
			continue;
		}
		found.push({
			...base,
			activity,
			action: "remove",
			reason: lease ? `clean and landed${held}: release the lease, then remove it` : "clean, landed, and unleased"
		});
	}
	return found;
}
function dirtyReason(entry) {
	return entry?.dirty === true ? "uncommitted changes" : "cannot tell whether it has uncommitted changes";
}
/** Every repository a unit's worktree is in, with its worktrees listed once. */
async function readRepos(ctx, units, from) {
	const exec = asyncExec(ctx.exec ?? realExec);
	const byPrimary = /* @__PURE__ */ new Map();
	const byRoot = /* @__PURE__ */ new Map();
	const read = async (primary) => {
		let repo = byPrimary.get(primary);
		if (!repo) {
			const listed = await listWorktrees({
				primaryRoot: primary,
				exec,
				ignore: LEASE_IGNORE
			}).catch(() => []);
			repo = {
				primary,
				entries: new Map(listed.map((e) => [e.root, e]))
			};
			byPrimary.set(primary, repo);
		}
		return repo;
	};
	const here = from ? await primaryRoot({
		from,
		exec
	}).catch(() => void 0) : void 0;
	if (here) await read(here);
	for (const unit of units) for (const checkout of [unit.worktree, unit.sharedWorktree]) {
		if (!checkout?.root || !existsSync(checkout.root)) continue;
		const primary = await primaryRoot({
			from: checkout.root,
			exec
		}).catch(() => checkout.primaryRoot);
		if (!primary) continue;
		const repo = await read(primary);
		const normalized = await normalizeWorktreePath(checkout.root).catch(() => resolve(checkout.root));
		const entry = repo.entries.get(normalized);
		if (entry) repo.entries.set(resolve(checkout.root), entry);
		byRoot.set(resolve(checkout.root), repo);
	}
	return {
		list: [...byPrimary.values()],
		byRoot
	};
}
/** The pull request states of one repository's branches, from one `gh pr list`. */
function ghPullRequestStates(exec) {
	return async (primaryRoot) => {
		const url = exec("git", [
			"-C",
			primaryRoot,
			"remote",
			"get-url",
			"origin"
		]);
		const slug = url ? /[:/]([^/:]+\/[^/]+?)(?:\.git)?$/.exec(url.trim())?.[1] : void 0;
		if (!slug) return void 0;
		const out = exec("gh", [
			"pr",
			"list",
			"--repo",
			slug,
			"--state",
			"all",
			"--limit",
			"1000",
			"--json",
			"headRefName,state"
		]);
		if (out === null) return void 0;
		try {
			const states = /* @__PURE__ */ new Map();
			for (const pr of JSON.parse(out)) {
				if (typeof pr.headRefName !== "string" || typeof pr.state !== "string") continue;
				states.set(pr.headRefName, [...states.get(pr.headRefName) ?? [], pr.state]);
			}
			return states;
		} catch {
			return;
		}
	};
}
// src/standing-home.ts
/**
* Decide what a registration does to a standing owner's home: `undefined` keeps whatever the record
* already has, `null` drops it, and a `StandingHome` replaces it. Every way a home can be wrong is
* refused here, before anything is written — a failure found at delivery time could only be a warning
* on someone else's send.
*
* The checks run in a fixed order so that a combination matching two refusals gets the first:
* a home flag outside a named standing registration, then `--home` with `--clear-home`, then a launch
* with no `--home`, then the folder, the launch, and the primary checkout.
*
* `--harness` is a home flag only on a standing registration; a plain `unit register` takes it for
* the session itself.
*/
function resolveHomeFlags(exec, flags, grokResolves) {
	if ((flags.home !== void 0 || flags.clearHome === true || flags.agent !== void 0) && !(flags.standing && flags.handle)) throw new Error("a home belongs only to a named standing owner — pass --standing --handle <name>");
	if (!flags.standing) return void 0;
	if (flags.home !== void 0 && flags.clearHome) throw new Error("--home and --clear-home contradict — pass one");
	if (flags.home === void 0 && (flags.agent !== void 0 || flags.harness !== void 0)) throw new Error("a launch needs --home: --agent and --harness name how to start a session in it");
	if (flags.clearHome) return null;
	if (flags.home === void 0) return void 0;
	const dir = resolve(flags.home);
	if (!existsSync(dir) || !statSync(dir).isDirectory()) throw new Error(`the home must already exist: ${flags.home}`);
	if (flags.agent === void 0 === (flags.harness === void 0)) throw new Error("a home needs exactly one of --agent or --harness");
	let launch;
	if (flags.harness !== void 0) {
		const grok = grokExecutableResolves({
			exec,
			grokResolves
		});
		try {
			launch = { harness: resolveHarnessName(flags.harness, grok).harness };
		} catch {
			throw new Error(`unrecognized --harness "${flags.harness}" (${allowedHarnessNames(grok)})`);
		}
	} else {
		const agent = flags.agent;
		try {
			resolveAgentDef({
				name: agent,
				cwd: dir
			});
		} catch {
			throw new Error(`the agent definition "${agent}" does not resolve from the home ${dir}`);
		}
		launch = { agent };
	}
	const primary = primaryRootOf$1(exec, dir);
	if (primary !== void 0 && realpathSync(primary) === realpathSync(dir)) throw new Error(`the home refuses the primary checkout ${dir} — a spawned unit never works there`);
	return {
		dir,
		...launch
	};
}
// src/store/errors.ts
/** A record file exists but its content didn't parse as JSON — a torn write (crash mid-`writeFileSync`,
* pre-atomic-write code path) or on-disk tampering. Carries the file path and the original parse
* error so a caller can report exactly what's broken and where, rather than "Unexpected token" with
* no location. */
var CorruptRecordError = class extends Error {
	file;
	constructor(file, cause) {
		super(`corrupt record at "${file}": ${cause instanceof Error ? cause.message : String(cause)}`, { cause });
		this.file = file;
		this.name = "CorruptRecordError";
	}
};
// src/store/lock.ts
var LockTimeoutError = class extends Error {
	name;
	constructor(name) {
		super(`timed out waiting for lock "${name}"`);
		this.name = name;
		this.name = "LockTimeoutError";
	}
};
function locksDir(root) {
	return join(root, "locks");
}
function lockDirFor(root, name) {
	return join(locksDir(root), `${name}.lock`);
}
/** Read a lock dir's recorded holder. Absent/corrupt/mid-acquire (holder.json not written yet) all
* read as "unknown" — never grounds to steal. An ambiguous read must never look like a green light. */
function readHolder(dir) {
	try {
		return JSON.parse(readFileSync(join(dir, "holder.json"), "utf8"));
	} catch {
		return;
	}
}
/** Locking's policy on `probeProcess`'s `'unknown'` state: treat it exactly like `'alive'` — i.e.
* NOT `'dead'`. The one invariant that must never break here is stealing a lock a live holder still
* holds, and `'unknown'` means "cannot rule out alive", so it can only ever be safe to fold it into
* the "do not steal" side. This is a local policy decision, not `probeProcess`'s — a different call
* site (a staleness reaper, say) folding `'unknown'` into "not provably alive" instead would be
* reading the SAME three states toward the opposite default, which is exactly the bug class this
* three-state type exists to force each call site to decide explicitly (see process-liveness.ts). */
function heldByLiveOrUnknownPid(pid) {
	return probeProcess(pid) !== "dead";
}
function sleepSync(ms) {
	if (ms <= 0) return;
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}
/**
* Attempt to reclaim an abandoned lock dir without ever discarding a LIVE one out from under its
* holder — the exact defect agmsg/firstmate's lock suites exist to catch (evidence.md items 3-4).
*
* `mkdirSync` on the lock path itself already arbitrates ordinary contention (EEXIST = someone else
* got there first); the harder race is a STEAL: two processes independently deciding the same lock
* looks dead. `renameSync` gives the same exclusivity `mkdirSync` gives for a fresh path, but for an
* EXISTING one — of any number of processes racing to rename the SAME source path away, exactly one
* succeeds and the rest get ENOENT. So the rename-away is the sole arbiter of "who gets to attempt
* the steal", not the earlier staleness read.
*
* That still leaves one race: the content we read as stale might not be the content we actually
* capture, if the true holder released and a NEW, live holder re-acquired at this same path between
* our staleness read and our rename. So after winning the rename, re-check the pid we ACTUALLY
* captured (not the one from the earlier read) — if it's alive, this was a live lock we grabbed by
* accident; put it back immediately (best-effort — if a third party has since re-mkdir'd the path,
* the invariant we're protecting already holds, so just drop our capture) and refuse to finalize.
*/
function tryReclaimStale(dir) {
	const grave = `${dir}.stale-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2)}`;
	try {
		renameSync(dir, grave);
	} catch (err) {
		if (err.code === "ENOENT") return false;
		throw err;
	}
	const captured = readHolder(grave);
	if (captured && heldByLiveOrUnknownPid(captured.pid)) {
		try {
			renameSync(grave, dir);
		} catch {
			rmSync(grave, {
				recursive: true,
				force: true
			});
		}
		return false;
	}
	rmSync(grave, {
		recursive: true,
		force: true
	});
	return true;
}
/**
* Acquire an advisory, mkdir-based lock at `root/locks/<name>.lock`. mkdir (not O_EXCL on a file) is
* the primitive here because a lock also needs to carry its holder metadata (pid + timestamp) for
* staleness detection, and a directory gives that a natural home (`holder.json` inside it) without a
* second file to keep in sync; `mkdirSync` on a non-existent path is exactly as atomic as an
* exclusive file create on every filesystem this tool targets (POSIX; NTFS via Node's Win32 mkdir).
*
* Blocks (busy-retries) until acquired or `timeoutMs` elapses, reclaiming a dead holder's lock along
* the way (see `tryReclaimStale`) but NEVER a live one — contention with a live holder always waits
* it out or times out, never steals.
*/
function acquireLock(root, name, opts = {}) {
	const retryDelayMs = opts.retryDelayMs ?? 20;
	const timeoutMs = opts.timeoutMs ?? 5e3;
	const dir = lockDirFor(root, name);
	mkdirSync(locksDir(root), { recursive: true });
	const deadline = Date.now() + timeoutMs;
	for (;;) try {
		mkdirSync(dir);
		writeFileSync(join(dir, "holder.json"), JSON.stringify({
			pid: process.pid,
			acquiredAt: Date.now()
		}));
		return { release: () => rmSync(dir, {
			recursive: true,
			force: true
		}) };
	} catch (err) {
		if (err.code !== "EEXIST") throw err;
		const holder = readHolder(dir);
		if (holder && !heldByLiveOrUnknownPid(holder.pid) && tryReclaimStale(dir)) continue;
		if (Date.now() > deadline) throw new LockTimeoutError(name);
		sleepSync(retryDelayMs);
	}
}
/** Acquire `name`, run `fn`, and always release — the shape every genuine read-modify-write in the
* store should use (`setMainPane`, `identity.ts`'s `claimPresence`/`clearPresence` today). */
function withLock(root, name, fn, opts) {
	const handle = acquireLock(root, name, opts);
	try {
		return fn();
	} finally {
		handle.release();
	}
}
/** `withLock` for an async read-decide-write: the lock is held until `fn`'s promise settles, not
* merely until it returns one. The wait to acquire is the same bounded, synchronous one. */
async function withLockAsync(root, name, fn, opts) {
	const handle = acquireLock(root, name, opts);
	try {
		return await fn();
	} finally {
		handle.release();
	}
}
// src/store/file-store.ts
/** Parse a record file's content, wrapping a `JSON.parse` failure in a typed, file-named
* `CorruptRecordError` instead of letting a bare `SyntaxError` bubble up from deep inside
* `listInbox`/`listAgents`/`getAgent` with no indication of WHICH file broke. A file that doesn't
* exist is a caller error — callers check existence first, so this only ever sees files known to
* be present but possibly torn (a crash mid-write predating the atomic-write fix, or on-disk
* tampering) — see evidence.md item 5, "no silent success on a broken store". */
function readJsonRecord(file) {
	const raw = readFileSync(file, "utf8");
	try {
		return JSON.parse(raw);
	} catch (err) {
		throw new CorruptRecordError(file, err);
	}
}
function readMessages(dir) {
	if (!existsSync(dir)) return [];
	return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJsonRecord(join(dir, f)));
}
/** Write `data` to `file` crash-safely: write to a sibling temp file first, then `renameSync` into
* place. `rename` is atomic within a filesystem (POSIX guarantees this; Node's Win32 rename is too
* for same-volume paths, which every path here is — always under the same store root), so any
* reader either sees the OLD complete content or the NEW complete content, never a truncated
* in-between. Before this fix, `putMessage`/`putAgent`/`putPaneIndex`/`setMainPane` called
* `writeFileSync` directly on the final path — only `ackMessage`'s move (a rename of an already-
* complete file) was atomic. A process crashing mid-`writeFileSync`, or a reader racing a writer on
* a large record, could hand `JSON.parse` a truncated file and throw an uncaught `SyntaxError` deep
* inside `listInbox`/`listAgents`/`getAgent`.
*
* Deliberately no `fsync` before the rename: this tool defends against a process CRASHING mid-write
* (the actual, observed risk in a daemonless multi-process CLI), where the page cache alone is
* sufficient, not against a power-loss/OS-crash losing unflushed pages, which cyberlegion doesn't
* claim to survive today (no writer here holds data the user can't just re-send). Add fsync if that
* durability bar ever changes.
*
* The temp name embeds pid + a counter so two writers to the SAME final path never collide on their
* own temp files mid-write (each writer's temp file is unique to it). */
let tmpCounter = 0;
function writeFileAtomic(file, data) {
	mkdirSync(dirname(file), { recursive: true });
	const tmp = `${file}.${process.pid}.${tmpCounter++}.tmp`;
	writeFileSync(tmp, data);
	renameSync(tmp, file);
}
function writeJson(file, data) {
	writeFileAtomic(file, `${JSON.stringify(data, null, 2)}\n`);
}
function writeText(file, text) {
	writeFileAtomic(file, text);
}
/** Build a path via `build()` for a READ-only lookup, treating a syntactically-invalid id
* (`InvalidIdError`) the same as "not found" rather than throwing. Reads are the wrong place to
* enforce id-shape: `resolveAgent`/`resolveRecipient` (identity.ts) speculatively probe an arbitrary
* ref — which may legitimately be a worktree BRANCH NAME containing `/` — as a candidate id before
* falling back to handle/branch lookup, so `getAgent('cyberlegion/unit-abc')` must fail soft, not
* throw, or that fallback chain breaks. The traversal risk this guards against (an id escaping the
* store root) only bites on a WRITE — nothing is ever created or overwritten by a probe that finds
* nothing — so a hard reject stays reserved for the write paths below (`putAgent`, `putMessage`,
* `putPaneIndex`, `writeBrief`), where a malformed id would otherwise put a stray file wherever it
* pointed. */
function readPathOrUndefined(build) {
	try {
		return build();
	} catch (err) {
		if (err instanceof InvalidIdError) return void 0;
		throw err;
	}
}
/** The on-disk `Store` implementation — current per-writer sharded `.json` layout (ADR-0020):
* one file per message/agent, collision-free filenames, ack = atomic rename into `read/`. */
var FileStore = class {
	root;
	constructor(root) {
		this.root = root;
	}
	ensureMarker() {
		ensureMarker(this.root);
	}
	putMessage(toId, msg) {
		writeFileAtomic(paths.messageFile(this.root, toId, msg.id), `${JSON.stringify(msg, null, 2)}\n`);
	}
	listInbox(id) {
		const inbox = readPathOrUndefined(() => paths.inboxDir(this.root, id));
		const read = readPathOrUndefined(() => paths.inboxReadDir(this.root, id));
		return {
			unread: inbox ? readMessages(inbox) : [],
			read: read ? readMessages(read) : []
		};
	}
	hasMailbox(id) {
		const dir = readPathOrUndefined(() => paths.inboxDir(this.root, id));
		return dir !== void 0 && existsSync(dir);
	}
	ackMessage(id, msgId) {
		const src = readPathOrUndefined(() => paths.messageFile(this.root, id, msgId));
		if (!src || !existsSync(src)) throw new Error(`"${msgId}" is not an unread message in this inbox`);
		const msg = readJsonRecord(src);
		const dest = paths.messageReadFile(this.root, id, msgId);
		mkdirSync(dirname(dest), { recursive: true });
		renameSync(src, dest);
		return msg;
	}
	removeMessage(id, msgId) {
		const unreadFile = readPathOrUndefined(() => paths.messageFile(this.root, id, msgId));
		if (unreadFile && existsSync(unreadFile)) {
			rmSync(unreadFile);
			return;
		}
		const readFile = readPathOrUndefined(() => paths.messageReadFile(this.root, id, msgId));
		if (readFile && existsSync(readFile)) {
			rmSync(readFile);
			return;
		}
		throw new Error(`"${msgId}" is not a message in this inbox`);
	}
	removeMailbox(id) {
		rmSync(paths.inboxDir(this.root, id), {
			recursive: true,
			force: true
		});
	}
	putAgent(rec) {
		writeJson(paths.agentFile(this.root, rec.id), rec);
	}
	getAgent(id) {
		const file = readPathOrUndefined(() => paths.agentFile(this.root, id));
		if (!file || !existsSync(file)) return void 0;
		return readJsonRecord(file);
	}
	listAgents() {
		const dir = paths.agentsDir(this.root);
		if (!existsSync(dir)) return [];
		return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJsonRecord(join(dir, f))).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
	}
	removeAgent(id) {
		rmSync(paths.agentFile(this.root, id), { force: true });
	}
	removeAgentData(id) {
		rmSync(paths.dataDir(this.root, id), {
			recursive: true,
			force: true
		});
	}
	putProject(rec) {
		writeJson(paths.projectFile(this.root, rec.id), rec);
	}
	getProject(id) {
		const file = readPathOrUndefined(() => paths.projectFile(this.root, id));
		if (!file || !existsSync(file)) return void 0;
		return readJsonRecord(file);
	}
	listProjects() {
		const dir = paths.projectsDir(this.root);
		if (!existsSync(dir)) return [];
		return readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => readJsonRecord(join(dir, f))).sort((a, b) => a.registeredAt.localeCompare(b.registeredAt));
	}
	putServiceLease(lease) {
		writeJson(paths.serviceLeaseFile(this.root, lease.project, lease.service), lease);
	}
	getServiceLease(project, service) {
		const file = readPathOrUndefined(() => paths.serviceLeaseFile(this.root, project, service));
		if (!file || !existsSync(file)) return void 0;
		return readJsonRecord(file);
	}
	putPaneIndex(pane, agentId) {
		writeText(paths.paneFile(this.root, pane), agentId);
	}
	resolvePaneId(pane) {
		const file = paths.paneFile(this.root, pane);
		return existsSync(file) ? readFileSync(file, "utf8").trim() : void 0;
	}
	findPaneByAgentId(agentId) {
		const dir = paths.panesDir(this.root);
		if (!existsSync(dir)) return void 0;
		for (const f of readdirSync(dir)) {
			if (!f.endsWith(".id")) continue;
			if (readFileSync(join(dir, f), "utf8").trim() === agentId) return f.slice(0, -3);
		}
	}
	removePaneIndex(pane) {
		rmSync(paths.paneFile(this.root, pane), { force: true });
	}
	writeBrief(agentId, text) {
		writeText(paths.briefFile(this.root, agentId), text);
	}
	readBrief(agentId) {
		const file = readPathOrUndefined(() => paths.briefFile(this.root, agentId));
		return file && existsSync(file) ? readFileSync(file, "utf8") : void 0;
	}
	setMainPane(pane) {
		withLock(this.root, "main-pane", () => {
			const file = paths.mainPaneFile(this.root);
			if (pane) {
				writeText(file, pane);
				return;
			}
			rmSync(file, { force: true });
		});
	}
	getMainPane() {
		const file = paths.mainPaneFile(this.root);
		return existsSync(file) ? readFileSync(file, "utf8").trim() : void 0;
	}
	withLock(name, fn) {
		return withLock(this.root, name, fn);
	}
	withLockAsync(name, fn) {
		return withLockAsync(this.root, name, fn);
	}
};
// src/unit-runtime.ts
/** A standing or service record is an address with no runtime of its own — nothing to stop or start. */
function assertHasRuntime(rec, ref) {
	if (rec.kind === "standing" || rec.kind === "service") throw new Error(`"${ref}" is a ${rec.kind} record — it has no runtime to stop, restart, or rebind`);
}
function assertNotSelf(ctx, rec, verb) {
	if (resolveSelfId(ctx) === rec.id) throw new Error(`a unit cannot ${verb} its own session — run unit ${verb} ${rec.handle} from another session`);
}
/** The pane a unit's runtime lives in: its record's own locator, else the pane pointer keyed by its
* id (a herdr peer stores its pane only there). */
function runtimePane(ctx, rec) {
	return rec.pane?.id ?? ctx.store.findPaneByAgentId(rec.id);
}
/** The adapter that owns a unit's pane: the record's own multiplexer when it names one, else the
* backend this environment selects. Undefined when neither is available. */
function paneAdapter(ctx, rec) {
	if (ctx.adapter) return ctx.adapter;
	if (rec.pane?.mux === "tmux") return tmuxMuxAdapter;
	if (rec.pane?.mux === "herdr") return herdrMuxAdapter;
	try {
		return selectSessionAdapter(ctx.env ?? process.env, ctx.exec ?? realExec);
	} catch {
		return;
	}
}
/** Record a deliberate end of the runtime: status `stopped`, no pane, the pane pointer dropped so a
* later session in that pane (a recycled id) never resolves to this unit. Everything else is kept. */
function markStopped(ctx, rec, pane) {
	const stopped = {
		...rec,
		status: "stopped",
		pane: null
	};
	saveAgent(ctx.store, stopped);
	if (pane) ctx.store.removePaneIndex(pane);
	return stopped;
}
/** Tear down a resolved unit's runtime and record it stopped, or throw when the backend still lists
* the pane — never recording a stop that did not happen. Shared by `stopUnit` and `restartUnit`. */
function stopRuntime(ctx, rec) {
	const pane = runtimePane(ctx, rec);
	if (!pane) return {
		agent: markStopped(ctx, rec, void 0),
		verified: false
	};
	const exec = ctx.exec ?? realExec;
	const adapter = paneAdapter(ctx, rec);
	if (!adapter) return {
		agent: markStopped(ctx, rec, pane),
		pane,
		verified: false
	};
	try {
		adapter.teardown(exec, { id: pane });
	} catch {}
	const listed = adapter.listPanes(exec);
	if (listed.some((p) => p.id === pane)) throw new Error(`stop did not take effect — the backend still lists pane ${pane} for unit "${rec.handle}"; its record is unchanged`);
	return {
		agent: markStopped(ctx, rec, pane),
		pane,
		verified: listed.length > 0
	};
}
/**
* End a unit's runtime and keep the unit: tear down its pane, confirm the backend no longer lists
* it, and mark the record `stopped` (pane-less, prune-exempt, still addressable by handle). The id,
* handle, inbox, brief, worktree, and last-seen are left as they were.
*/
function stopUnit(ctx, ref) {
	const rec = resolveAgent(ctx.store, ref);
	assertHasRuntime(rec, ref);
	assertNotSelf(ctx, rec, "stop");
	if (rec.status === "stopped") return {
		agent: rec,
		verified: true,
		alreadyStopped: true
	};
	return {
		...stopRuntime(ctx, rec),
		alreadyStopped: false
	};
}
/**
* Give a unit a fresh runtime and keep the unit: stop a still-running session (the same verified stop
* as `stopUnit`), open a new session at the unit's cwd with the launch it was spawned with, bind the
* record to the new pane, and ring it. When the record carries the harness's conversation id and the
* harness can resume by id, the session resumes that conversation and is rung to continue, with the
* plain launch as a shell fallback should the harness reject the id; otherwise (or with `fresh`) it
* starts empty and is rung to read its brief — a rebrief. An exited unit is refused: its session
* ended without a `unit stop`, and the multiplexer that resumes agents has already brought back any
* that were coming back. Every refusal runs before anything is torn down.
*
* The unit is recorded `stopped` before the open, so a restart interrupted between the two leaves an
* ordinary stopped unit and a rerun recovers it; nothing needs a separate repair path.
*/
async function restartUnit(ctx, ref, options = {}) {
	const rec = resolveAgent(ctx.store, ref);
	assertHasRuntime(rec, ref);
	assertNotSelf(ctx, rec, "restart");
	if (rec.status === "exited") throw new Error(`unit "${rec.handle}" has exited — restart takes only a running or stopped unit; spawn a new unit instead, or run unit rebind ${rec.handle} from a session resumed by hand`);
	const harness = rec.harness;
	if (!harness || !(harness in LAUNCH_MAP)) throw new Error(`unit "${rec.handle}" has harness "${rec.harness ?? ""}", not in the launch map (${Object.keys(LAUNCH_MAP).join(" | ")}) — cannot restart it`);
	if (!existsSync(rec.cwd)) throw new Error(`unit "${rec.handle}" cannot restart — its cwd ${rec.cwd} is gone; spawn a new unit instead`);
	let stopped = rec;
	let previousPane;
	if (rec.status !== "stopped") {
		const res = stopRuntime(ctx, rec);
		stopped = res.agent;
		previousPane = res.pane;
	}
	const env = ctx.env ?? process.env;
	const exec = ctx.exec ?? realExec;
	const launch = stopped.launch ?? LAUNCH_MAP[harness];
	const resume = stopped.conversation && !options.fresh ? resumeLaunch(harness, launch, stopped.conversation) : void 0;
	const at = stopped.worktree ? "workspace" : "tab";
	let target;
	let adapter;
	try {
		adapter = ctx.adapter ?? selectSessionAdapter(env, exec);
		const label = at === "workspace" ? { label: deriveWorkspaceLabel({
			brief: ctx.store.readBrief(rec.id) ?? "",
			handle: rec.handle,
			id: rec.id
		}) } : {};
		target = adapter.open(exec, {
			cwd: stopped.cwd,
			launch: resume ? composeLaunchLine(ctx, adapter.name, rec.id, resume, {
				bindSelf: true,
				fallback: launch
			}) : composeLaunchLine(ctx, adapter.name, rec.id, launch, { bindSelf: true }),
			at,
			from: callerPane(adapter, normalizeMuxEnv(env)),
			...label
		});
	} catch (err) {
		throw new Error(`restart could not open a session — unit "${rec.handle}" is stopped, with its inbox, brief, and worktree kept; rerun unit restart ${rec.handle}: ${err instanceof Error ? err.message : String(err)}`);
	}
	const mux = adapter.name;
	const bound = {
		...stopped,
		status: "active",
		pane: openedPaneLocator(exec, mux, target.id, ctx.env ?? process.env),
		lastSeen: new Date(ctx.now?.() ?? Date.now()).toISOString()
	};
	saveAgent(ctx.store, bound);
	ctx.store.putPaneIndex(target.id, rec.id);
	const briefPath = bound.brief;
	const wake = await wakeSpawn(() => adapter, exec, {
		target,
		briefPath: briefPath ?? "",
		noWake: options.noWake || !briefPath,
		resumed: !!resume
	}, options.nudgeOpts);
	return {
		agent: bound,
		...previousPane ? { previousPane } : {},
		pane: target.id,
		launch,
		resumed: !!resume,
		rung: wake.rung,
		...wake.warning ? { warning: wake.warning } : {}
	};
}
function probeLiveness(ctx, rec) {
	if (rec.kind === "standing" || rec.kind === "service") return "none";
	if (rec.status === "stopped") return "stopped";
	if (rec.status === "exited") return "exited";
	if (rec.pane?.mux === "herdr" && rec.pane.terminal) {
		const at = locateTerminal(ctx.exec ?? realExec, rec.pane.terminal);
		return at === void 0 ? "unknown" : at === "gone" ? "gone" : "live";
	}
	const pane = runtimePane(ctx, rec);
	const adapter = pane ? paneAdapter(ctx, rec) : void 0;
	if (!pane || !adapter) return "unknown";
	const listed = adapter.listPanes(ctx.exec ?? realExec);
	if (listed.length === 0) return "unknown";
	return listed.some((p) => p.id === pane) ? "live" : "gone";
}
/**
* Bind a unit to the calling pane — for a session a person started by hand (with its harness's own
* resume flag, say) that should be this unit rather than a new one. Never takes a pane another live
* unit holds, and never binds a unit whose runtime may still be running elsewhere: two sessions
* answering as one unit is the failure this refuses.
*/
function rebindUnit(ctx, ref) {
	const rec = resolveAgent(ctx.store, ref);
	assertHasRuntime(rec, ref);
	const cur = callingStorablePane(ctx);
	if (!cur) throw new Error("unit rebind needs to run inside a tmux or herdr pane — there is no pane to bind");
	const oldPane = runtimePane(ctx, rec);
	if (rec.pane?.mux === cur.mux && rec.pane.id === cur.pane && ctx.store.resolvePaneId(cur.pane) === rec.id) return rec;
	const holderId = ctx.store.resolvePaneId(cur.pane);
	const holder = holderId && holderId !== rec.id ? loadAgent(ctx.store, holderId) : void 0;
	const leaving = holder && holder.status !== "stopped" && holder.status !== "exited" ? holder : void 0;
	if (leaving) assertMayLeave(ctx, leaving);
	const liveness = probeLiveness(ctx, rec);
	const ownTerminal = !!cur.terminal && rec.pane?.mux === "herdr" && rec.pane.terminal === cur.terminal;
	if (oldPane && oldPane !== cur.pane && !ownTerminal && (liveness === "live" || liveness === "unknown")) throw new Error(`unit "${rec.handle}" may still be running in pane ${oldPane} — stop it first (unit stop ${rec.handle})`);
	const bound = {
		...rec,
		status: "active",
		pane: {
			mux: cur.mux,
			id: cur.pane,
			...cur.terminal ? { terminal: cur.terminal } : {},
			...muxScope(ctx.exec ?? realExec, ctx.env ?? process.env, cur.mux, cur.pane)
		},
		lastSeen: new Date(ctx.now?.() ?? Date.now()).toISOString()
	};
	const conversation = leaving ? callingConversation(ctx) : void 0;
	if (conversation) bound.conversation = conversation;
	if (leaving) {
		const { conversation: _gone, ...rest } = leaving;
		saveAgent(ctx.store, {
			...rest,
			status: "stopped",
			pane: null
		});
	}
	saveAgent(ctx.store, bound);
	if (oldPane && oldPane !== cur.pane) ctx.store.removePaneIndex(oldPane);
	ctx.store.putPaneIndex(cur.pane, rec.id);
	return bound;
}
/**
* A session may leave its own live unit for the one it is rebinding to only when that unit is a
* duplicate a plain `unit register` minted (#284) — the session herdr resumed registered again before
* it could find its unit. A unit `spawn` made (a brief, or a worktree spawn leased) is real work, and
* a unit with unread mail would strand that mail, so both keep the pane. A pane held by a unit that is
* not the caller's is never taken.
*/
function assertMayLeave(ctx, holder) {
	function refuse(why) {
		throw new Error(`this pane belongs to unit "${holder.handle}" (${holder.id}) — ${why}`);
	}
	if (resolveSelfId(ctx) !== holder.id) refuse("rebind never takes another unit's pane");
	if (holder.brief || holder.worktree?.lease) refuse("rebind never leaves a unit that spawn made");
	const unread = unreadCount(ctx, holder.id);
	if (unread === void 0) refuse("its mailbox is unreadable, so rebind cannot tell whether it holds unread mail");
	if (unread > 0) refuse(`it holds ${unread} unread message(s); read or ack them before rebind leaves it`);
}
function hasHonestReset(harness) {
	if (!harness) return false;
	try {
		resetCommandFor(harness);
		return true;
	} catch {
		return false;
	}
}
/** The controls that work on this runtime, from the record and the probed liveness — never from a
* pane's display name, which any session can set. */
function controlsFor(ctx, rec, liveness) {
	if (liveness === "none") return [];
	const controls = [];
	if (liveness === "live") {
		controls.push("focus", "nudge", "read");
		if (hasHonestReset(rec.harness)) controls.push("clear");
	}
	if (runtimePane(ctx, rec) !== void 0 && (liveness === "live" || liveness === "gone" || liveness === "unknown")) controls.push("stop");
	if (liveness !== "exited" && rec.harness && rec.harness in LAUNCH_MAP && existsSync(rec.cwd)) controls.push("restart");
	if (liveness === "stopped" || liveness === "exited" || liveness === "gone") controls.push("rebind");
	controls.push("close");
	return controls;
}
/**
* The read-only runtime view an observing client polls: where the runtime is, whether the backend
* lists it right now, and what can be done with it. Writes nothing — not the target's record, not a
* client registration — so any number of clients can watch and reconnect without owning anything.
*/
function showUnit(ctx, ref) {
	const rec = resolveAgent(ctx.store, ref);
	const liveness = probeLiveness(ctx, rec);
	const pane = runtimePane(ctx, rec);
	const mux = rec.pane?.mux ?? (pane ? paneAdapter(ctx, rec)?.name : void 0);
	return {
		id: rec.id,
		handle: rec.handle,
		...rec.harness ? { harness: rec.harness } : {},
		status: rec.status,
		liveness,
		activity: activityOf(rec, readActivity(ctx, [rec])),
		pane: pane && mux ? {
			mux,
			id: pane
		} : null,
		cwd: rec.cwd,
		worktree: rec.worktree ?? null,
		sharedWorktree: rec.sharedWorktree ?? null,
		lastSeen: rec.lastSeen,
		controls: controlsFor(ctx, rec, liveness)
	};
}
/**
* Record the harness's conversation id on the calling unit, from the JSON its SessionStart hook hands
* `mail hook` on stdin (`session_id`, which Claude Code and Codex both send). The hook fires on every
* session start in the pane — a fresh start, a resume, a `/clear` — so the record follows the
* conversation the pane is in now. Best-effort and silent: an unparseable input, no id, or a caller
* that is not a unit records nothing and never fails the harness hook.
*/
function recordConversation(ctx, hookInput) {
	let id;
	try {
		id = JSON.parse(hookInput)?.session_id;
	} catch {
		return;
	}
	if (typeof id !== "string" || id === "") return;
	const meId = resolveSelfId(ctx, { conversation: id });
	const rec = meId ? loadAgent(ctx.store, meId) : void 0;
	if (!rec || rec.kind === "standing" || rec.kind === "service" || rec.conversation === id) return;
	saveAgent(ctx.store, {
		...rec,
		conversation: id
	});
}
/** How many unread messages a unit holds: 0 for a unit never mailed, undefined when its mailbox
* cannot be read. */
function unreadCount(ctx, id) {
	try {
		return ctx.store.hasMailbox(id) ? ctx.store.listInbox(id).unread.length : 0;
	} catch {
		return;
	}
}
// src/wake/await.ts
/** Internal poll interval — not user-facing (the round-trip cost of one `mail await` cycle). */
const POLL_MS$1 = 1e3;
const DEFAULT_TIMEOUT_MS = 6e5;
const DEFAULT_MAX_WAIT_S = 240;
/**
* Block on the caller's UNREAD inbox until a message matching `thread` (and optional `from`)
* arrives, polling on a fixed ~1s internal interval. Three unambiguous outcomes:
*
* - `matched` — a message arrived; it is printed by the caller AND acked here (moved to read/), so
*   it leaves the unread set. Block-then-read: each await consumes exactly its round.
* - `waiting` — this call's internal poll cycle hit its `maxWaitS` cap (default 240s, always well
*   under a harness tool-timeout SIGKILL) with no match yet. A clean, non-error return the caller
*   re-arms on (calls `awaitReply` again) — NOT the same as giving up.
* - `timed-out` — the caller's overall `timeoutMs` (default 600_000ms / 600s; `0` = wait forever)
*   elapsed across re-arms with no match. The caller should exit non-zero.
*/
async function awaitReply(ctx, input) {
	const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS;
	const maxWaitMs = (input.maxWaitS ?? DEFAULT_MAX_WAIT_S) * 1e3;
	const now = input.now ?? (() => Date.now());
	const sleep = input.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const start = now();
	const cycleDeadline = start + maxWaitMs;
	for (;;) {
		const items = inbox(ctx, {
			meId: input.meId,
			unread: true,
			thread: input.thread,
			from: input.from
		});
		if (items.length > 0) {
			const message = items[0];
			ack(ctx, input.meId, message.id);
			return {
				kind: "matched",
				message
			};
		}
		const elapsed = now() - start;
		if (timeoutMs !== 0 && elapsed >= timeoutMs) return { kind: "timed-out" };
		if (now() >= cycleDeadline) return { kind: "waiting" };
		await sleep(POLL_MS$1);
	}
}
// src/wake/watch.ts
const POLL_MS = 1e3;
/**
* A continuous foreground observer: prints each NEW matching message as it arrives, polling on a
* fixed ~1s interval, until interrupted (or `maxIterations` in tests). Never acks — a message
* `watch` prints stays unread and still surfaces later in `mail inbox`/`mail await`.
*/
async function watchMail(ctx, input, onMessage, opts = {}) {
	const sleep = opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
	const seen = /* @__PURE__ */ new Set();
	for (const m of inbox(ctx, {
		meId: input.meId,
		thread: input.thread,
		from: input.from
	})) seen.add(m.id);
	let iterations = 0;
	for (;;) {
		const items = inbox(ctx, {
			meId: input.meId,
			thread: input.thread,
			from: input.from
		});
		for (const m of items) {
			if (seen.has(m.id)) continue;
			seen.add(m.id);
			onMessage(m);
		}
		iterations++;
		if (opts.maxIterations != null && iterations >= opts.maxIterations) return;
		await sleep(POLL_MS);
	}
}
// src/cli.ts
const VERSION = globalThis.__SKILL_SCRIPT__?.version ?? JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")).version;
function ctxOf(opts) {
	return {
		store: new FileStore(resolveRoot({ space: opts.space })),
		env: process.env,
		self: selfInvocation()
	};
}
function formatOf(opts) {
	return opts.format === "json" ? "json" : "toon";
}
function requireSelf(ctx) {
	const id = resolveSelfId(ctx);
	if (!id) fail("no identity in this session — run `cyberlegion unit register` first");
	bumpLastSeen(ctx, id);
	return id;
}
function withGlobals(cmd) {
	return cmd.option("--space <path>", "isolate the hub root (overrides the global hub / $CYBERLEGION_ROOT)").addOption(new Option("--format <format>", "output format").choices(["toon", "json"]).default("toon"));
}
/**
* After a command that registers, spawns, closes, renames, or culls units, mirror the hub's units
* into cynapse as participants (`participants.ts`). A no-op when cynapse is not installed.
*/
function syncsUnits(cmd) {
	return cmd.hook("postAction", async (_cmd, action) => {
		const opts = action.opts();
		if (action.name() === "who" && !opts.reconcile) return;
		if (opts.dryRun) return;
		await syncCynapse(ctxOf(opts).store);
	});
}
const program = new Command();
program.name("cyberlegion").description("Harness-agnostic agent session spawning and messaging over the filesystem").version(VERSION).enablePositionalOptions();
const unit = program.command("unit").description("legion units — register, discover, spawn, and reap");
/** The standing-owner branch of `unit register --standing` (folds the old `identity owner`). */
function runStanding(ctx, opts, home) {
	if (!opts.handle) {
		const standing = listAgents(ctx.store).filter((a) => a.kind === "standing");
		emit(formatOf(opts), {
			toon: toonList("agents", standing, [
				{
					key: "id",
					get: (a) => a.id
				},
				{
					key: "handle",
					get: (a) => a.handle
				},
				{
					key: "harness",
					get: (a) => a.harness ?? "-"
				},
				{
					key: "status",
					get: (a) => a.status
				}
			], `${standing.length} standing`),
			json: standing
		});
		return;
	}
	const liveClaim = listAgents(ctx.store).find((a) => a.handle === opts.handle && a.kind !== "standing" && a.status !== "exited");
	const rec = registerStanding(ctx, {
		handle: opts.handle,
		home
	});
	if (opts.harness === "cursor" && rec.home && "harness" in rec.home && rec.home.harness === "grok") nextStep("cursor is deprecated");
	if (liveClaim) console.error(`a live session already claims handle "${opts.handle}"`);
	emit(formatOf(opts), {
		toon: toonObject({
			id: rec.id,
			handle: rec.handle,
			kind: rec.kind,
			status: rec.status,
			home: rec.home?.dir ?? "none",
			...rec.home ? { launch: rec.home.agent ? `agent ${rec.home.agent}` : `harness ${rec.home.harness}` } : {}
		}),
		json: rec
	});
}
syncsUnits(withGlobals(unit.command("register"))).description("register or refresh this session identity (or --standing: a session-independent owner inbox)").option("--handle <name>", "human handle for this agent").option("--harness <h>", "claude | cursor | grok | codex (else auto-detected; grok when the grok executable resolves)").option("--standing", "mint a standing, session-independent owner inbox (bare, with no --handle: list them)").option("--home <dir>", "with --standing: the existing folder a presence is spawned in when mail arrives and none is live").option("--agent <name>", "with --home: launch that agent definition, resolved from the home").option("--clear-home", "with --standing: drop the owner's home").action((opts) => {
	const ctx = ctxOf(opts);
	let home;
	try {
		home = resolveHomeFlags(ctx.exec ?? realExec, opts, grokExecutableResolves(ctx));
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	if (opts.standing) {
		runStanding(ctx, opts, home);
		return;
	}
	const { rec, minted, cursorAlias } = registerSelf(ctx, {
		handle: opts.handle,
		harness: opts.harness
	});
	emit(formatOf(opts), {
		toon: toonObject({
			id: rec.id,
			handle: rec.handle,
			harness: rec.harness ?? "-",
			status: rec.status
		}),
		json: rec
	});
	if (cursorAlias) nextStep("cursor is deprecated");
	if (minted && rec.pane) nextStep(`minted new unit ${rec.id} — no unit is registered for this pane or conversation`);
});
withGlobals(unit.command("claim")).description("bind the caller's unit as a standing owner's presence; --show reads it, --clear unbinds").argument("<handle>", "standing owner handle").option("--clear", "unbind the presence (a no-op when nothing is bound)").option("--show", "print the bound presence instead of claiming").action((handle, opts) => {
	const ctx = ctxOf(opts);
	if (opts.show) {
		let presence;
		try {
			presence = resolvePresence(ctx.store, handle);
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err));
		}
		emit(formatOf(opts), {
			toon: toonObject({ presence: presence?.id ?? "none" }),
			json: { presence: presence?.id ?? null }
		});
		return;
	}
	if (opts.clear) {
		try {
			clearPresence(ctx, handle);
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err));
		}
		emit(formatOf(opts), {
			toon: toonObject({ presence: "none" }),
			json: { presence: null }
		});
		return;
	}
	let rec;
	try {
		rec = claimPresence(ctx, handle);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonObject({
			owner: rec.handle,
			presence: rec.presence
		}),
		json: {
			owner: rec.handle,
			presence: rec.presence
		}
	});
});
withGlobals(unit.command("whoami")).description("print this session own identity").action((opts) => {
	const ctx = ctxOf(opts);
	const id = resolveSelfId(ctx);
	if (!id) fail("no identity in this session — run `cyberlegion unit register` first");
	const rec = loadAgent(ctx.store, id);
	if (!rec) fail(`registered self id "${id}" has no agent record`);
	emit(formatOf(opts), {
		toon: toonObject({
			id: rec.id,
			handle: rec.handle,
			harness: rec.harness ?? "-",
			status: rec.status
		}),
		json: rec
	});
});
function runWho(opts) {
	const ctx = ctxOf(opts);
	let here = () => true;
	if (opts.sameServer) try {
		here = onCallerServer(ctx);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	touch(ctx);
	if (opts.reconcile) reconcile(ctx, {
		adopt: true,
		onDeprecatedCursor: () => nextStep("cursor is deprecated")
	});
	fillConversations(ctx);
	const listed = listAgents(ctx.store).filter((a) => (opts.all || a.status !== "exited") && here(a));
	const read = readActivity(ctx, listed);
	const agents = listed.map((a) => ({
		...a,
		activity: activityOf(a, read)
	}));
	emit(formatOf(opts), {
		toon: toonList("units", agents, [
			{
				key: "id",
				get: (a) => a.id
			},
			{
				key: "handle",
				get: (a) => a.handle
			},
			{
				key: "harness",
				get: (a) => a.harness ?? "-"
			},
			{
				key: "status",
				get: (a) => a.status
			},
			{
				key: "activity",
				get: (a) => a.activity
			},
			{
				key: "pane",
				get: (a) => a.pane?.id ?? "-"
			},
			{
				key: "shared",
				get: (a) => a.sharedWorktree?.root ?? "-"
			}
		], `${agents.length} units`),
		json: agents
	});
	if (agents.length === 0) nextStep("cyberlegion unit register to join");
}
syncsUnits(withGlobals(unit.command("who"))).description("list the addressable units").option("--all", "include exited units").option("--reconcile", "live-probe the current mux: cull dead-pane records and adopt unbound harness-bearing panes before listing").option("--same-server", "only units whose pane is on the caller's multiplexer server (its herdr session or tmux server)").action(runWho);
syncsUnits(withGlobals(unit.command("prune"))).description("mark dead units exited, delete exited units that leave no work on disk, and release the worktree lease of exited units and of holders with no unit record once the work has landed").option("--dry-run", "change nothing: report every stale unit and worktree, what would clean it up, and why anything is kept").action(async (opts) => {
	const ctx = ctxOf(opts);
	if (opts.dryRun) return runStaleReport(ctx, formatOf(opts));
	touch(ctx);
	const landed = await landedWorktrees(ctx);
	const repos = await leaseRepos(ctx, process.cwd());
	const read = readActivity(ctx, listAgents(ctx.store));
	const busy = (rec) => ["working", "blocked"].includes(activityOf(rec, read));
	const marked = prune(ctx, {
		landed,
		busy
	});
	const released = await releaseExitedLeases(ctx, {
		landed,
		busy
	});
	const freed = new Set(released.map((r) => r.id));
	const changed = [...marked.filter((r) => !freed.has(r.id)), ...released];
	const orphaned = await releaseOrphanLeases(ctx, {
		repos,
		isRecorded: recordedInGlobalHub()
	});
	const rows = [...changed.map((r) => ({
		id: r.id,
		handle: r.handle,
		pruned: r.pruned,
		lease: r.lease
	})), ...orphaned.map((o) => ({
		...o,
		handle: "-",
		pruned: "-"
	}))];
	const leases = orphaned.length ? `, ${orphaned.length} unrecorded leases (${orphaned.filter((o) => o.lease === "kept").length} kept)` : "";
	emit(formatOf(opts), {
		toon: toonList("pruned", rows, [
			{
				key: "id",
				get: (a) => a.id
			},
			{
				key: "handle",
				get: (a) => a.handle
			},
			{
				key: "pruned",
				get: (a) => a.pruned
			},
			{
				key: "lease",
				get: (a) => a.lease ?? "-"
			},
			{
				key: "worktree",
				get: (a) => a.worktree ?? "-"
			},
			{
				key: "reason",
				get: (a) => a.reason ?? "-"
			}
		], `${changed.length} pruned (${changed.filter((a) => a.pruned === "deleted").length} deleted)${leases}`),
		json: [...changed, ...orphaned.map((o) => ({
			...o,
			pruned: "-"
		}))]
	});
});
/** Whether the global hub has a record for a holder. A prune over an isolated hub (`--space`) has no
* record of the units in it, and their leases are not its to release. */
function recordedInGlobalHub() {
	const ids = new Set(listAgents(new FileStore(resolveRoot({ env: {} }))).map((u) => u.id));
	return (id) => ids.has(id);
}
/** `unit prune --dry-run`: the stale report (`stale.ts`), with nothing written. */
async function runStaleReport(ctx, format) {
	const found = await findStale(ctx, {
		from: process.cwd(),
		isRecorded: recordedInGlobalHub()
	});
	const count = (action) => found.filter((f) => f.action === action).length;
	emit(format, {
		toon: toonList("stale", found, [
			{
				key: "kind",
				get: (f) => f.kind
			},
			{
				key: "handle",
				get: (f) => f.handle ?? "-"
			},
			{
				key: "worktree",
				get: (f) => f.worktree ?? "-"
			},
			{
				key: "activity",
				get: (f) => f.activity
			},
			{
				key: "action",
				get: (f) => f.action
			},
			{
				key: "reason",
				get: (f) => f.reason
			}
		], `${found.length} stale (${count("prune")} prune, ${count("close")} close, ${count("remove")} remove, ${count("keep")} keep)`),
		json: found
	});
	if (count("prune") > 0) nextStep("cyberlegion unit prune");
}
/** What a model/effort/harness field reads when no source set it and the harness's own default applies. */
const HARNESS_DEFAULT = "(harness default)";
/** The effort a spawn reports: what launched, or the level asked for marked not applied. */
function reportedEffort(launched) {
	if (launched.effortNotApplied) return `${launched.effortNotApplied} (not applied)`;
	return launched.effort ?? HARNESS_DEFAULT;
}
/** Warn on stderr when the launch dropped an effort it could not carry: cursor with no model, or with
* no `<model>-<level>` id in `cursor-agent models`. */
function warnEffortNotApplied(spawnInput) {
	const { effortNotApplied: level, model } = spawnInput.launched;
	if (!level) return;
	if (model) {
		console.error(`${spawnInput.input.harness} carries effort only in a model id that cursor-agent models lists, and it lists no "${model}-${level}"; effort "${level}" not applied — launching ${model} at its default effort (run cursor-agent models to pick an id)`);
		return;
	}
	console.error(`${spawnInput.input.harness} carries effort only as a parameter on a named model and none was set; effort "${level}" not applied — launching at the harness default model and effort (pass --model to apply it)`);
}
/** The launch options `unit spawn` and `service start` share. */
function withSpawnOptions(cmd) {
	return withGlobals(cmd).option("--harness <h>", "claude | cursor | grok | codex (required unless --agent/--agent-file resolves one)").option("--agent <name>", "resolve an agent def (.agents/agents/<name>.md) for harness/model/effort/instructions").option("--agent-file <path>", "read an exact agent def file instead of resolving by name").option("--model <name>", "model for this launch only (flag > agent def > harness default)").option("--effort <level>", "effort for this launch only (flag > agent def > harness default)").option("--task <text>", "brief text, or - for stdin").option("--brief-file <path>", "read the brief from a file").option("--handle <name>", "handle for the new peer").option("--branch <name>", "branch for the new worktree (default cyberlegion/unit-<id>)").option("--worktree-path <path>", "where to check out the new worktree").option("-C, --repo <path>", "create the worktree from the git repository containing <path>, not the current directory's").option("--base <ref>", "start the new worktree's branch from <ref> (default: fetch origin and use its default branch, else local HEAD)").option("--cwd <path>", "spawn the session in an existing directory; create no worktree (mutually exclusive with --branch/--worktree-path/--repo/--base)").addOption(new Option("--at <placement>", "where to open the new session (default: new-worktree → workspace, --cwd → tab)").choices([
		"pane:right",
		"pane:down",
		"tab",
		"workspace"
	])).option("--no-wake", "suppress the first-turn doorbell (spawn idle; the caller drives the first turn itself)");
}
/**
* A spawn whose pane cannot take its first turn — a trust prompt or unknown dialog left showing, or a
* harness that exited — is a failure the caller must see, not a best-effort warning. The spawn still
* landed, so the report names the step that finishes it, and the exit code is non-zero.
*/
function reportTrustBlocked(res) {
	if (!res.trustBlocked) return;
	console.error(res.trustBlocked);
	if (res.trust === "exited") console.error(`then: cyberlegion unit close ${res.agent.handle}`);
	else if (res.agent.brief) {
		const doorbell = spawnDoorbell(res.agent.brief).replaceAll("'", "'\\''");
		console.error(`then: cyberlegion unit nudge ${res.agent.handle} --message '${doorbell}'`);
	}
	process.exitCode = 1;
}
/** A spawn that wanted origin's default branch and cut from local HEAD instead says so: the unit may
* start behind its upstream, and the caller would otherwise not know. */
function reportBaseFallback(res) {
	if (res.base?.fallback) console.error(`base: fell back to local HEAD — ${res.base.fallback}`);
}
function defineSpawn(cmd) {
	return syncsUnits(withSpawnOptions(cmd)).description("launch a new peer session in its own git worktree (tmux or herdr)").action(async (opts) => {
		const ctx = ctxOf(opts);
		touch(ctx);
		let spawnInput;
		try {
			spawnInput = spawnCommandInput(opts, listCursorModels, grokExecutableResolves(ctx));
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err));
		}
		if (spawnInput.cursorAlias) nextStep("cursor is deprecated");
		warnEffortNotApplied(spawnInput);
		const res = await spawnAndWake(ctx, spawnInput.input, { noWake: spawnInput.noWake });
		if (res.warning) console.error(`first-turn doorbell not confirmed (peer still spawned; nudge it manually): ${res.warning}`);
		reportTrustBlocked(res);
		reportBaseFallback(res);
		emit(formatOf(opts), {
			toon: toonObject({
				spawned: res.agent.id,
				handle: res.agent.handle,
				harness: res.agent.harness,
				model: spawnInput.launched.model ?? HARNESS_DEFAULT,
				effort: reportedEffort(spawnInput.launched),
				worktree: res.agent.worktree?.root,
				reused: res.reused ?? "-",
				base: res.base?.ref,
				pane: res.pane,
				rung: res.rung,
				trust: res.trust
			}),
			json: {
				agent: res.agent,
				pane: res.pane,
				launch: res.launch,
				base: res.base,
				...res.reused !== void 0 ? { reused: res.reused } : {},
				model: spawnInput.launched.model ?? HARNESS_DEFAULT,
				effort: reportedEffort(spawnInput.launched),
				rung: res.rung,
				trust: res.trust
			}
		});
		nextStep(`cyberlegion unit read ${res.agent.id}`);
	});
}
defineSpawn(unit.command("spawn"));
syncsUnits(withGlobals(unit.command("close"))).description("release the unit's worktree lease (or remove a worktree it holds no lease on), tear down its session, and reap its state (the inverse of spawn)").argument("<id>", "unit id, handle, or worktree branch/CR ref").option("--force", "discard uncommitted changes in a worktree close removes (refused for a unit on the primary checkout)").option("--keep-worktree", "leave the worktree on disk for reuse and reap everything else (skips the dirty check)").action(async (ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const agent = resolveAgent(ctx.store, ref);
	const res = await decommission(ctx, {
		id: agent.id,
		force: opts.force,
		keepWorktree: opts.keepWorktree
	});
	emit(formatOf(opts), {
		toon: toonObject({
			closed: agent.id,
			worktree: res.worktreeRoot ?? "-",
			retained: res.retainedWorktree ?? "-",
			lease: res.lease ? res.lease.released ? "released" : res.lease.reason : "-",
			pane: res.pane ?? "-"
		}),
		json: res
	});
});
withGlobals(unit.command("stop")).description("end a unit's session and keep the unit — its id, handle, inbox, brief, and worktree stay (unit close destroys them)").argument("<ref>", "unit id, handle, or worktree branch/CR ref").action((ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const res = stopUnit(ctx, ref);
	emit(formatOf(opts), {
		toon: toonObject({
			stopped: res.agent.id,
			pane: res.pane ?? "-",
			verified: res.verified,
			already: res.alreadyStopped
		}),
		json: {
			stopped: res.agent.id,
			pane: res.pane ?? null,
			verified: res.verified,
			alreadyStopped: res.alreadyStopped
		}
	});
	if (!res.alreadyStopped) nextStep(`cyberlegion unit restart ${res.agent.handle}`);
});
withGlobals(unit.command("restart")).description("give a unit a new session and keep the unit — stops a running session, relaunches it resuming the harness's recorded conversation where it can, and otherwise rebriefs it").argument("<ref>", "unit id, handle, or worktree branch/CR ref").option("--no-wake", "do not ring the new session to read its brief (the caller briefs it by mail)").option("--fresh", "start an empty session and rebrief it, even when the unit's conversation could be resumed").action(async (ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const res = await restartUnit(ctx, ref, {
		noWake: opts.wake === false,
		fresh: opts.fresh === true
	});
	emit(formatOf(opts), {
		toon: toonObject({
			restarted: res.agent.id,
			previous: res.previousPane ?? "-",
			pane: res.pane,
			resumed: res.resumed,
			rung: res.rung
		}),
		json: res
	});
	if (res.warning) nextStep(`warning: ${res.warning}`);
});
withGlobals(unit.command("rebind")).description("bind a stopped unit to the calling pane — for a session started by hand, or resumed after it registered a duplicate, that should be this unit").argument("<ref>", "unit id, handle, or worktree branch/CR ref").action((ref, opts) => {
	const rec = rebindUnit(ctxOf(opts), ref);
	emit(formatOf(opts), {
		toon: toonObject({
			rebound: rec.id,
			pane: rec.pane?.id ?? "-"
		}),
		json: {
			rebound: rec.id,
			pane: rec.pane
		}
	});
});
withGlobals(unit.command("show")).description("show a unit's runtime: where it is, whether it is live now, and the controls that work on it (read-only)").argument("<ref>", "unit id, handle, or worktree branch/CR ref").action((ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const view = showUnit(ctx, ref);
	emit(formatOf(opts), {
		toon: toonObject({
			id: view.id,
			handle: view.handle,
			harness: view.harness ?? "-",
			status: view.status,
			liveness: view.liveness,
			activity: view.activity,
			pane: view.pane ? `${view.pane.mux}:${view.pane.id}` : "-",
			cwd: view.cwd,
			worktree: view.worktree?.root ?? "-",
			shared: view.sharedWorktree?.root ?? "-",
			lastSeen: view.lastSeen,
			controls: view.controls.join(",") || "-"
		}),
		json: view
	});
});
withGlobals(unit.command("focus")).description("move input focus to a peer's session, named by a ref or picked by its worktree's repo/branch").argument("[ref]", "unit id, handle, or worktree branch/CR ref").option("--repo <name>", "pick the one live unit in this repository (its primary checkout's folder name, else its cwd's)").option("--branch <name>", "pick the one live unit whose worktree is on this branch").action((ref, opts) => {
	const selector = {
		repo: opts.repo,
		branch: opts.branch
	};
	if (ref !== void 0 && (selector.repo !== void 0 || selector.branch !== void 0)) fail("a ref and --repo/--branch cannot be combined — pass one or the other");
	const ctx = ctxOf(opts);
	touch(ctx);
	const { agent, pane } = focusUnit(ctx, ref ?? selector);
	const focused = ref ?? agent.id;
	emit(formatOf(opts), {
		toon: toonObject({
			focused,
			pane
		}),
		json: {
			ref: focused,
			pane
		}
	});
});
withGlobals(unit.command("nudge")).description("deliver text as a turn in a peer's session — by default a doorbell telling them to check their mail; --message relays any text (e.g. a decision) instead").argument("<ref>", "unit id, handle, or worktree branch/CR ref").option("--message <text>", "text delivered as a turn in the peer session", DELIVERY_DOORBELL).action(async (ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const { pane, message, resubmits } = await nudgeUnit(ctx, ref, { message: opts.message });
	emit(formatOf(opts), {
		toon: toonObject({
			nudged: ref,
			pane
		}),
		json: {
			ref,
			pane,
			message,
			resubmits
		}
	});
});
withGlobals(unit.command("read")).description("scrape a peer's session screen").argument("<ref>", "unit id, handle, or worktree branch/CR ref").option("--lines <n>", "trailing lines to capture", (v) => Number.parseInt(v, 10)).action((ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const { pane, output } = readUnit(ctx, ref, { lines: opts.lines });
	console.log(readCommandOutput(formatOf(opts), {
		ref,
		pane,
		output
	}));
});
withGlobals(unit.command("clear")).description("reset a warm peer's context to cold by injecting its own harness fresh-context command — keeps the pane/session warm; tears down nothing").argument("<ref>", "unit id, handle, or worktree branch/CR ref").action(async (ref, opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	let res;
	try {
		res = await clearUnit(ctx, ref);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonObject({
			cleared: ref,
			pane: res.pane,
			command: res.command
		}),
		json: {
			cleared: ref,
			pane: res.pane,
			command: res.command
		}
	});
});
const project = program.command("project").description("register and resolve projects (one per git repository)");
function projectFields(p) {
	return {
		id: p.id,
		name: p.name,
		root: p.root
	};
}
/** A project, with the repository's native ID handed to cynapse when it is installed: the channel
* cynapse keys by that ID, if anyone has created it. */
async function emitProject(ctx, opts, rec) {
	const address = await projectAddress(ctx.store, rec, ctx.exec ?? realExec);
	const project = address ? {
		...rec,
		subject: address.subject
	} : rec;
	emit(formatOf(opts), {
		toon: toonObject({
			...projectFields(project),
			...address ? { channel: address.channel?.handle ?? "none" } : {}
		}),
		json: address ? {
			...project,
			...address.channel ? { channel: address.channel } : {}
		} : project
	});
}
withGlobals(project.command("register")).description("register (or refresh) the project containing a directory — any checkout of it").option("--dir <path>", "a directory inside the project (default: the current directory)").action(async (opts) => {
	const ctx = ctxOf(opts);
	let rec;
	try {
		rec = registerProject({ store: ctx.store }, { dir: opts.dir });
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	await emitProject(ctx, opts, rec);
});
withGlobals(project.command("list")).description("list the registered projects").action((opts) => {
	const projects = listProjects(ctxOf(opts).store);
	emit(formatOf(opts), {
		toon: toonList("projects", projects, [
			{
				key: "id",
				get: (p) => p.id
			},
			{
				key: "name",
				get: (p) => p.name
			},
			{
				key: "root",
				get: (p) => p.root
			}
		], `${projects.length} projects`),
		json: projects
	});
	if (projects.length === 0) nextStep("cyberlegion project register to add the current repository");
});
withGlobals(project.command("show")).description("resolve a registered project by id, path, or unique name").argument("<ref>", "project id, a path inside any of its checkouts, or its name").action(async (ref, opts) => {
	const ctx = ctxOf(opts);
	let rec;
	try {
		rec = resolveProject({ store: ctx.store }, ref);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	await emitProject(ctx, opts, rec);
});
const service = program.command("service").description("project services — one authoritative owner each, fenced by generation");
function serviceFields(v) {
	return {
		project: v.project.id,
		service: v.lease.service,
		endpoint: v.endpoint.id,
		generation: v.lease.generation,
		state: v.lease.state,
		holder: v.lease.holder ?? null,
		health: v.health,
		control: v.control,
		...v.note ? { note: v.note } : {}
	};
}
function toonFields(fields) {
	return Object.fromEntries(Object.entries(fields).map(([k, v]) => [k, v ?? "-"]));
}
function emitService(opts, fields) {
	emit(formatOf(opts), {
		toon: toonObject(toonFields(fields)),
		json: fields
	});
}
/** Run a service operation, rendering any refusal through `fail` (stderr + non-zero exit). */
function orFail(fn) {
	try {
		return fn();
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
}
const generationOf = (v) => Number.parseInt(v, 10);
/** `service <verb> [project] <name>`: with one argument it is the name, and the project is the one
* containing the current directory (registered on first use, like any path). */
function serviceTarget(first, second) {
	return second === void 0 ? [".", first] : [first, second];
}
/** A unit reference option, defaulting to the calling session's own identity. */
function unitOrSelf(ctx, ref) {
	return ref ? orFail(() => resolveAgent(ctx.store, ref)).id : requireSelf(ctx);
}
withGlobals(service.command("resolve")).description("show a service's owner, generation, health, and whether its session is controllable").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	emitService(opts, serviceFields(orFail(() => resolveService(ctx, projectRef, name))));
});
withGlobals(service.command("acquire")).description("resolve the healthy owner, or reserve the right to start one (exactly one caller wins)").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").option("--ttl <ms>", "how long the reservation holds before another caller may take over", generationOf).option("--force-generation <n>", "reserve even over a healthy owner — must name the current generation", generationOf).action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	const res = orFail(() => acquireService(ctx, projectRef, name, {
		by: resolveSelfId(ctx),
		ttlMs: opts.ttl,
		...opts.forceGeneration !== void 0 ? { force: { generation: opts.forceGeneration } } : {}
	}));
	emitService(opts, {
		outcome: res.outcome,
		...serviceFields(res.view),
		...res.outcome === "reserved" ? {
			token: res.token,
			expiresAt: res.lease.reservation?.expiresAt
		} : {}
	});
	if (res.outcome === "reserved") nextStep(`start the runtime, then: cyberlegion service bind ${projectRef} ${name} --generation ${res.lease.generation} --token ${res.token}`);
	else if (res.outcome === "starting") nextStep(`another caller is starting it — re-run to resolve: cyberlegion service resolve ${projectRef} ${name}`);
});
withGlobals(service.command("bind")).description("complete a reservation: make a live unit (default: this session) the owner").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").requiredOption("--generation <n>", "the reserved generation", generationOf).requiredOption("--token <token>", "the reservation token from acquire").option("--unit <ref>", "the unit to bind (default: this session)").action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	const unitId = unitOrSelf(ctx, opts.unit);
	emitService(opts, serviceFields(orFail(() => bindService(ctx, projectRef, name, {
		generation: opts.generation,
		token: opts.token,
		unit: unitId
	}))));
});
withGlobals(service.command("release")).description("abandon a reservation (--token) or step down as owner (default: this session)").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").requiredOption("--generation <n>", "the current generation", generationOf).option("--token <token>", "release a reservation instead of an active ownership").option("--unit <ref>", "the owning unit (default: this session)").action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	const input = opts.token ? {
		generation: opts.generation,
		token: opts.token
	} : {
		generation: opts.generation,
		unit: unitOrSelf(ctx, opts.unit)
	};
	emitService(opts, serviceFields(orFail(() => releaseService(ctx, projectRef, name, input))));
});
withGlobals(service.command("handoff")).description("transfer ownership to another live unit under a new generation").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").requiredOption("--generation <n>", "the current generation", generationOf).requiredOption("--to <ref>", "the unit taking over").option("--from <ref>", "the current owner (default: this session)").action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	const from = unitOrSelf(ctx, opts.from);
	const to = orFail(() => resolveAgent(ctx.store, opts.to)).id;
	emitService(opts, serviceFields(orFail(() => handoffService(ctx, projectRef, name, {
		generation: opts.generation,
		from,
		to
	}))));
});
withGlobals(service.command("verify")).description("the fencing check: exit 0 only when the unit (default: this session) owns the service at this generation").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").requiredOption("--generation <n>", "the generation the caller believes it owns", generationOf).option("--unit <ref>", "the unit to check (default: this session)").action((first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	const unitId = unitOrSelf(ctx, opts.unit);
	emitService(opts, serviceFields(orFail(() => verifyOwnership(ctx, projectRef, name, {
		unit: unitId,
		generation: opts.generation
	}))));
});
syncsUnits(withSpawnOptions(service.command("start"))).description("resolve the healthy owner, or spawn one peer and bind it — concurrent starts launch once").argument("<project-or-name>", "project id, path, or unique name — omit to use the current directory").argument("[name]", "service name").option("--ttl <ms>", "how long the reservation holds while the peer launches", generationOf).action(async (first, second, opts) => {
	const [projectRef, name] = serviceTarget(first, second);
	const ctx = ctxOf(opts);
	touch(ctx);
	let spawnInput;
	try {
		spawnInput = spawnCommandInput(opts, listCursorModels, grokExecutableResolves(ctx));
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	warnEffortNotApplied(spawnInput);
	let warning;
	let res;
	try {
		res = await startService(ctx, projectRef, name, {
			by: resolveSelfId(ctx),
			ttlMs: opts.ttl,
			launch: async () => {
				const spawned = await spawnAndWake(ctx, spawnInput.input, { noWake: spawnInput.noWake });
				warning = spawned.warning;
				reportTrustBlocked(spawned);
				reportBaseFallback(spawned);
				if (spawned.trust === "exited") throw new Error(`unit "${spawned.agent.handle}" did not start`);
				return {
					unit: spawned.agent.id,
					pane: spawned.pane
				};
			}
		});
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	if (warning) console.error(`first-turn doorbell not confirmed (peer still spawned; nudge it manually): ${warning}`);
	emitService(opts, {
		outcome: res.outcome,
		...serviceFields(res.view)
	});
	if (res.outcome === "starting") nextStep(`another caller is starting it — re-run to resolve: cyberlegion service resolve ${projectRef} ${name}`);
});
const mail = program.command("mail").description("durable inter-agent messaging");
function defineSend(cmd) {
	return withGlobals(cmd).description("send a message to a peer (by handle or id)").requiredOption("--to <peer>", "recipient handle or id").option("--from <id>", "sender id (else this session own identity)").option("--subject <s>", "subject").option("--body <text>", "message body").option("--body-file <path>", "read body from a file, or - for stdin").option("--thread <id>", "thread id").option("--reply-to <msg>", "message id this replies to").option("--blocked", "mark that you are blocked waiting on the recipient's answer").option("--no-nudge", "suppress the delivery doorbell (do not wake the recipient's pane)").action(async (opts) => {
		const ctx = ctxOf(opts);
		const fromId = opts.from ?? requireSelf(ctx);
		const body = resolveBody(opts.body, opts.bodyFile);
		const msg = send({ store: ctx.store }, {
			fromId,
			to: opts.to,
			subject: opts.subject,
			body,
			thread: opts.thread,
			replyTo: opts.replyTo,
			blocked: opts.blocked
		});
		const wake = await wakeRecipient(ctx.store, () => selectSessionAdapter(ctx.env ?? process.env), realExec, {
			toId: msg.to,
			fromId,
			noNudge: opts.nudge === false,
			spawnHome: (owner) => spawnPresence(ctx, owner)
		});
		if (wake.warning) console.error(`delivery doorbell not confirmed (message still delivered): ${wake.warning}`);
		emit(formatOf(opts), {
			toon: toonObject({
				sent: msg.id,
				to: opts.to,
				subject: msg.subject,
				rung: wake.rung,
				...wake.spawned ? { spawned: wake.spawned } : {}
			}),
			json: {
				...msg,
				rung: wake.rung,
				...wake.spawned ? { spawned: wake.spawned } : {}
			}
		});
	});
}
defineSend(mail.command("send"));
/** The `mail inbox` listing's columns: `blocked` says the sender is waiting on the reader, `origin`
* names where it sent from (empty for mail sent before origins were recorded). */
const INBOX_COLUMNS = [
	{
		key: "id",
		get: (m) => m.id
	},
	{
		key: "from",
		get: (m) => m.fromHandle
	},
	{
		key: "subject",
		get: (m) => m.subject ?? ""
	},
	{
		key: "read",
		get: (m) => m.read
	},
	{
		key: "blocked",
		get: (m) => m.blocked === true
	},
	{
		key: "origin",
		get: (m) => originLabel(m.origin)
	}
];
/** List a resolved inbox (the caller's own or an --owner mailbox) as TOON with an aggregate;
* `readCmd` is the follow-up read command prefix surfaced as the next step. */
function emitInbox(ctx, opts, meId, readCmd) {
	const items = inbox({ store: ctx.store }, {
		meId,
		unread: opts.unread,
		from: opts.from,
		thread: opts.thread
	});
	const unreadCount = items.filter((i) => !i.read).length;
	emit(formatOf(opts), {
		toon: toonList("messages", items, INBOX_COLUMNS, `${items.length} messages (${unreadCount} unread)`),
		json: items
	});
	const firstUnread = items.find((m) => !m.read);
	if (firstUnread) nextStep(`${readCmd} ${firstUnread.id}`);
}
/** List another unit's mailbox read-only (`--unit`). Its `mailbox` state tells a missing mailbox
* from an empty one; an unreadable one is reported on stdout and exits 1, never read as empty. */
function emitUnitInbox(ctx, opts, ref) {
	let unit;
	try {
		unit = resolveUnitMailbox(ctx.store, ref);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	const result = unitInbox({ store: ctx.store }, {
		meId: unit.id,
		unread: opts.unread,
		from: opts.from,
		thread: opts.thread
	});
	const unreadCount = result.messages.filter((m) => !m.read).length;
	const summary = result.mailbox === "none" ? "no mailbox" : result.mailbox === "unreadable" ? `mailbox unreadable: ${result.error}` : `${result.messages.length} messages (${unreadCount} unread)`;
	emit(formatOf(opts), {
		toon: [toonObject({
			unit: unit.id,
			handle: unit.handle,
			mailbox: result.mailbox
		}), toonList("messages", result.messages, INBOX_COLUMNS, summary)].join("\n"),
		json: {
			unit: unit.id,
			handle: unit.handle,
			...result
		}
	});
	if (result.mailbox === "unreadable") {
		console.error(JSON.stringify({ error: `mailbox of ${unit.id} is unreadable: ${result.error}` }));
		process.exitCode = 1;
	}
}
function runInbox(opts) {
	const ctx = ctxOf(opts);
	touch(ctx);
	if (opts.unit) {
		emitUnitInbox(ctx, opts, opts.unit);
		return;
	}
	emitInbox(ctx, opts, opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx), "cyberlegion mail read");
}
withGlobals(mail.command("inbox")).description("list your mail").option("--unread", "only un-acked mail").option("--from <id>", "filter by sender").option("--thread <id>", "filter to messages carrying this thread id").option("--owner <handle>", "target a standing owner's mailbox instead of this session's own").addOption(new Option("--unit <handle|id>", "list another unit's mailbox read-only (exited units too); never acks, reports mailbox: none|present|unreadable").conflicts("owner")).action(runInbox);
withGlobals(mail.command("read")).description("read a message; --ack consumes it in the same step, otherwise it only peeks").argument("<msg-id>", "message id").option("--ack", "acknowledge the message in the same step (idempotent — no error if already acked)").option("--owner <handle>", "read a standing owner's mailbox instead of this session's own").action((msgId, opts) => {
	const ctx = ctxOf(opts);
	const meId = opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx);
	if (opts.ack) {
		const { msg, acked } = readAck({ store: ctx.store }, meId, msgId);
		emit(formatOf(opts), {
			toon: toonObject({
				id: msg.id,
				from: msg.fromHandle,
				subject: msg.subject,
				body: msg.body,
				acked
			}),
			json: {
				...msg,
				acked
			}
		});
		return;
	}
	const msg = peek({ store: ctx.store }, meId, msgId);
	if (!msg) fail(`"${msgId}" is not a message in this inbox`);
	emit(formatOf(opts), {
		toon: toonObject({
			id: msg.id,
			from: msg.fromHandle,
			subject: msg.subject,
			body: msg.body
		}),
		json: msg
	});
	nextStep(`cyberlegion mail ack ${msg.id}${opts.owner ? ` --owner ${opts.owner}` : ""}`);
});
withGlobals(mail.command("ack")).description("acknowledge a message (moves it out of the unread set)").argument("<msg-id>", "message id").option("--owner <handle>", "ack a standing owner's mailbox instead of this session's own").action((msgId, opts) => {
	const ctx = ctxOf(opts);
	const meId = opts.owner ? resolveOwnerMailbox(ctx.store, opts.owner) : requireSelf(ctx);
	const msg = ack({ store: ctx.store }, meId, msgId);
	emit(formatOf(opts), {
		toon: toonObject({
			acked: msg.id,
			from: msg.fromHandle,
			subject: msg.subject
		}),
		json: msg
	});
});
withGlobals(mail.command("delete")).description("permanently remove a message from your inbox (unread or already-acked)").argument("<msg-id>", "message id").action((msgId, opts) => {
	const ctx = ctxOf(opts);
	const meId = requireSelf(ctx);
	deleteMessage({ store: ctx.store }, meId, msgId);
	emit(formatOf(opts), {
		toon: toonObject({ deleted: msgId }),
		json: { deleted: msgId }
	});
});
withGlobals(mail.command("await")).description("block until a thread-correlated reply arrives, print it, and ack it").requiredOption("--thread <id>", "thread id to wait on").option("--from <h>", "only match a reply from this sender").option("--timeout <ms>", "give up after this many ms with no match (0 = wait forever); exits non-zero on timeout", (v) => Number.parseInt(v, 10), 6e5).option("--max-wait <s>", "self-cap for one internal poll cycle, in seconds — returns the clean \"waiting\" sentinel at this cap so the caller can re-arm rather than blocking past a harness tool-timeout", (v) => Number.parseInt(v, 10), 240).addHelpText("after", "\nThree outcomes:\n  matched      — exit 0; the message is printed on stdout and acked (moved out of the unread set).\n  waiting      — exit 0; a stderr \"waiting\" line and nothing on stdout — the per-call --max-wait\n                 cap was hit with no match yet; re-run the same command to keep waiting.\n  timed-out    — exit 1; a clear stderr message and nothing on stdout — --timeout elapsed with no match.\n").action(async (opts) => {
	const ctx = ctxOf(opts);
	const meId = requireSelf(ctx);
	const outcome = await awaitReply({ store: ctx.store }, {
		meId,
		thread: opts.thread,
		from: opts.from,
		timeoutMs: opts.timeout,
		maxWaitS: opts.maxWait
	});
	if (outcome.kind === "matched") {
		const msg = outcome.message;
		emit(formatOf(opts), {
			toon: toonObject({
				id: msg.id,
				from: msg.fromHandle,
				subject: msg.subject,
				body: msg.body
			}),
			json: msg
		});
		return;
	}
	if (outcome.kind === "waiting") {
		console.error(`waiting — no reply on thread "${opts.thread}" within --max-wait ${opts.maxWait}s; re-run to keep waiting`);
		return;
	}
	fail(`no reply on thread "${opts.thread}" within ${opts.timeout}ms`);
});
withGlobals(mail.command("watch")).description("stream new matching mail as it arrives — an observer only, it never acks; Ctrl-C to stop").option("--thread <id>", "filter to a thread").option("--from <h>", "filter by sender").action(async (opts) => {
	const ctx = ctxOf(opts);
	const meId = requireSelf(ctx);
	await watchMail({ store: ctx.store }, {
		meId,
		thread: opts.thread,
		from: opts.from
	}, (msg) => {
		emit(formatOf(opts), {
			toon: toonObject({
				id: msg.id,
				from: msg.fromHandle,
				subject: msg.subject,
				body: msg.body
			}),
			json: msg
		});
	});
});
withGlobals(mail.command("hook")).description("emit the harness hook injection payload (raw JSON on stdout, not TOON)").option("--event <event>", "SessionStart", "SessionStart").action((opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	if (!process.stdin.isTTY) try {
		recordConversation(ctx, readFileSync(0, "utf8"));
	} catch {}
	const payload = injectInbox(ctx, opts.event);
	if (payload) console.log(JSON.stringify(payload));
});
const agent = program.command("agent").description("resolve reusable agent definitions");
const INSTRUCTIONS_PREVIEW_LEN = 200;
function truncated(text, full) {
	if (full || text.length <= INSTRUCTIONS_PREVIEW_LEN) return text;
	return `${text.slice(0, INSTRUCTIONS_PREVIEW_LEN)}… (${text.length} chars total, pass --full)`;
}
function agentDefFields(d) {
	return {
		name: d.name,
		description: d.description,
		model: d.model ?? HARNESS_DEFAULT,
		effort: d.effort,
		harness: d.harness ?? HARNESS_DEFAULT,
		warm: d.warm ?? false,
		interactive: d.interactive ?? false,
		path: d.path
	};
}
withGlobals(agent.command("list")).description("list resolvable agent definitions under .agents/agents/").option("--dir <path>", "project dir to search from", process.cwd()).action((opts) => {
	const defs = listAgentDefs({
		cwd: opts.dir,
		grokResolves: grokExecutableResolves(ctxOf(opts))
	});
	emit(formatOf(opts), {
		toon: toonList("defs", defs, [
			{
				key: "name",
				get: (d) => d.name
			},
			{
				key: "model",
				get: (d) => d.model ?? "-"
			},
			{
				key: "harness",
				get: (d) => d.harness ?? "-"
			}
		], `${defs.length} agent definitions`),
		json: defs
	});
	if (defs.length === 0) nextStep("add a .md file under .agents/agents/ to define one");
});
withGlobals(agent.command("show")).description("show a resolved agent definition (model/effort/harness/warm/interactive + instructions)").argument("<name>", "agent def name (file stem under .agents/agents/)").option("--dir <path>", "project dir to search from", process.cwd()).option("--full", "show the full instructions body (default: truncated)").action((name, opts) => {
	let def;
	try {
		def = resolveAgentDef({
			name,
			cwd: opts.dir
		});
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonObject({
			...agentDefFields(def),
			instructions: truncated(def.instructions, opts.full)
		}),
		json: {
			...def,
			instructions: opts.full ? def.instructions : truncated(def.instructions, opts.full)
		}
	});
});
withGlobals(agent.command("resolve")).description("emit the full machine payload for a def — for a routing caller to compose a launch/spawn from").argument("[name]", "agent def name (omit when passing --file)").option("--file <path>", "read an exact def file instead of resolving by name (plugin-scoped escape hatch)").option("--dir <path>", "project dir to search from", process.cwd()).action((name, opts) => {
	let def;
	try {
		def = resolveAgentDef({
			name,
			file: opts.file,
			cwd: opts.dir
		});
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonObject(agentDefFields(def)),
		json: def
	});
});
withGlobals(agent.command("path")).description("print the resolved def file path").argument("<name>", "agent def name (file stem under .agents/agents/)").option("--dir <path>", "project dir to search from", process.cwd()).action((name, opts) => {
	let def;
	try {
		def = resolveAgentDef({
			name,
			cwd: opts.dir
		});
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonObject({ path: def.path }),
		json: { path: def.path }
	});
});
const ALLOW_CLI_HINT = "cyberlegion init --allow-cli to add the cyberlegion rules to Claude Code's permissions.allow, so units can mail their results back";
const mux = program.command("mux").description("the unit-agnostic pane layer — multiplexer detection and diagnostics");
withGlobals(mux.command("doctor")).description("probe harness, multiplexer (ancestry-discovered), hub root, and self-id").action((opts) => {
	const ctx = ctxOf(opts);
	const harness = detectHarness(void 0, ctx) ?? "unknown";
	const probe = probeMultiplexer(ctx.exec ?? realExec, normalizeMuxEnv(ctx.env ?? process.env));
	const selfId = resolveSelfId(ctx) ?? "-";
	const settingsFile = claudeUserSettingsFile(ctx.env ?? process.env);
	const claudeState = (state) => harness === "claude" ? state(settingsFile) : "n/a";
	const permissionRule = claudeState(permissionRuleState);
	const settings = {
		permissionRule,
		forceCloseRule: claudeState(forceCloseRuleState),
		mailEnvironment: claudeState(mailEnvironmentState)
	};
	const report = {
		harness,
		mux: probe.mux,
		pane: probe.pane,
		via: probe.via,
		hubRoot: ctx.store.root,
		selfId
	};
	emit(formatOf(opts), {
		toon: toonObject({
			...report,
			...settings
		}),
		json: {
			...report,
			...settings
		}
	});
	if (permissionRule === "missing") nextStep(ALLOW_CLI_HINT);
	if (probe.mux !== "none") nextStep(`export CYBER_MUX=${probe.mux}${probe.pane ? ` CYBER_MUX_PANE=${probe.pane}` : ""} — pin the fast-path, skip ancestry discovery on later calls`);
});
withGlobals(mux.command("mode")).description("report the detected session-backend mode").action((opts) => {
	const ctx = ctxOf(opts);
	let mode = "none";
	try {
		mode = selectSessionAdapter(ctx.env ?? process.env).name;
	} catch {}
	emit(formatOf(opts), {
		toon: toonObject({ mode }),
		json: { mode }
	});
});
withGlobals(program.command("attach")).description("bind this pane as the hub's main pane (the owner's live presence); --show reads it, --clear unbinds").option("--clear", "unbind the main pane (a no-op when nothing is bound)").option("--show", "print the bound main pane instead of binding").action((opts) => {
	const ctx = ctxOf(opts);
	if (opts.show) {
		const pane = ctx.store.getMainPane();
		emit(formatOf(opts), {
			toon: toonObject({ mainPane: pane ?? "none" }),
			json: { mainPane: pane ?? null }
		});
		return;
	}
	if (opts.clear) {
		ctx.store.setMainPane(null);
		emit(formatOf(opts), {
			toon: toonObject({ mainPane: "none" }),
			json: { mainPane: null }
		});
		return;
	}
	const cur = currentPane(normalizeMuxEnv(ctx.env ?? process.env));
	if (!cur) fail("no multiplexer pane to bind — run this from inside a tmux or herdr pane");
	ctx.store.setMainPane(cur.pane);
	emit(formatOf(opts), {
		toon: toonObject({ mainPane: cur.pane }),
		json: { mainPane: cur.pane }
	});
});
withGlobals(program.command("admin").description("hub-state maintenance").command("migrate")).description("merge one hub root state into another (e.g. an old project-local root into the global hub)").requiredOption("--from <path>", "source hub root").requiredOption("--to <path>", "destination hub root").action((opts) => {
	const res = migrateStore(new FileStore(resolve(opts.from)), new FileStore(resolve(opts.to)));
	emit(formatOf(opts), {
		toon: toonObject({
			agents: res.agents,
			messages: res.messages,
			briefs: res.briefs
		}),
		json: res
	});
});
withGlobals(program.command("init")).description("resolve this session harness, set up the Legion surfacing hook, and advise owner binding").option("--agent <h>", "claude | cursor | grok | codex (else auto-detected; grok when the grok executable resolves)").option("--dir <path>", "project dir to write config into", process.cwd()).option("--pin <version>", "version the npx fallback of the cursor hook fetches (e.g. the bundled plugin version)").option("--allow-cli", "add the cyberlegion rules to Claude Code's user permissions.allow (claude only)").option("--allow-force-close", "add the user-approved `unit close --force` rule to Claude Code's user autoMode.allow (claude only)").option("--mark-mail-local", "add a note that `mail send` is local messaging to Claude Code's user autoMode.environment (claude only)").action((opts) => {
	const ctx = ctxOf(opts);
	let harness;
	try {
		const detected = detectHarnessResult(opts.agent, ctx);
		if (!detected) fail("could not detect harness — pass --agent claude|cursor|codex");
		if (detected.cursorAlias) nextStep("cursor is deprecated");
		harness = detected.harness;
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	for (const [flag, set] of [
		["--allow-cli", opts.allowCli],
		["--allow-force-close", opts.allowForceClose],
		["--mark-mail-local", opts.markMailLocal]
	]) if (set && harness !== "claude") fail(`${flag} applies to claude only, not ${harness}`);
	let permissionRule;
	let forceCloseRule;
	let mailEnvironment;
	if (harness === "claude") {
		const settingsFile = claudeUserSettingsFile(ctx.env ?? process.env);
		const setting = (add, write, state) => add ? write(settingsFile) : state(settingsFile);
		try {
			permissionRule = setting(opts.allowCli, addPermissionRule, permissionRuleState);
			forceCloseRule = setting(opts.allowForceClose, addForceCloseRule, forceCloseRuleState);
			mailEnvironment = setting(opts.markMailLocal, addMailEnvironmentNote, mailEnvironmentState);
		} catch (err) {
			fail(err instanceof Error ? err.message : String(err));
		}
	}
	let results;
	try {
		results = install(harness, opts.dir, opts.pin);
	} catch (err) {
		fail(err instanceof Error ? err.message : String(err));
	}
	emit(formatOf(opts), {
		toon: toonList("hooks", results, [
			{
				key: "event",
				get: (r) => r.event
			},
			{
				key: "status",
				get: (r) => r.status
			},
			{
				key: "file",
				get: (r) => r.file
			}
		], `harness ${harness}, ${results.length} hooks${permissionRule ? `, permission rule ${permissionRule}, force-close rule ${forceCloseRule}, mail environment ${mailEnvironment}` : ""}`),
		json: {
			harness,
			hooks: results,
			...permissionRule && {
				permissionRule,
				forceCloseRule,
				mailEnvironment
			}
		}
	});
	if (permissionRule === "missing") nextStep(ALLOW_CLI_HINT);
	if (!listAgents(ctx.store).some((a) => a.kind === "standing")) {
		nextStep("cyberlegion unit register --standing --handle <name> to mint the durable owner inbox");
		nextStep("cyberlegion attach to bind this pane as the owner live presence");
	}
});
defineSpawn(program.command("spawn"));
defineSend(program.command("send"));
withGlobals(program.command("inbox")).description("list your mail (alias of `mail inbox`)").option("--unread", "only un-acked mail").option("--from <id>", "filter by sender").option("--thread <id>", "filter to messages carrying this thread id").action(runInbox);
syncsUnits(withGlobals(program.command("who"))).description("list the addressable units (alias of `unit who`)").option("--all", "include exited units").option("--reconcile", "live-probe the current mux: cull dead-pane records and adopt unbound harness-bearing panes before listing").option("--same-server", "only units whose pane is on the caller's multiplexer server (its herdr session or tmux server)").action(runWho);
withGlobals(program).action((opts) => {
	const ctx = ctxOf(opts);
	touch(ctx);
	const id = resolveSelfId(ctx);
	const rec = id ? loadAgent(ctx.store, id) : void 0;
	const unread = id ? inbox({ store: ctx.store }, {
		meId: id,
		unread: true
	}).length : 0;
	const units = listAgents(ctx.store).filter((a) => a.status !== "exited").length;
	emit(formatOf(opts), {
		toon: toonObject({
			self: rec?.handle ?? id ?? "-",
			harness: rec?.harness ?? "-",
			unread,
			units
		}),
		json: {
			self: rec ? {
				id: rec.id,
				handle: rec.handle,
				harness: rec.harness
			} : null,
			unread,
			units
		}
	});
	if (!id) nextStep("cyberlegion unit register to join");
	else if (unread > 0) nextStep("cyberlegion mail inbox --unread");
});
/**
* Run the CLI. Exported rather than executed at module scope so the command bodies are reachable
* from a test: with a bare `program.parseAsync(process.argv)` here, importing this module ran the
* whole CLI, so every `.action()` body — and every option wire inside it — was unreachable, and a
* flag that stopped being forwarded changed real behavior with the suite green.
*
* `bin/cyberlegion.mjs` calls this; nothing else should.
*/
async function runCli(argv = process.argv) {
	try {
		await program.parseAsync(argv);
	} catch (err) {
		console.error(JSON.stringify({ error: err instanceof Error ? err.message : String(err) }));
		process.exit(1);
	}
}
export { runCli };
