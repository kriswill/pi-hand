// The scripts that `ph completions SHELL` prints. They hold no list of anything: at Tab
// they ask the program that was typed, so they fit every later version.
import {
  accessSync,
  constants,
  existsSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { root } from "./layout.ts";
import { powershell } from "./powershell.ts";
import { typed } from "./words.ts";

// All of them run only a program with an absolute path. A relative one, such as ./pi-hand or
// a relative folder in PATH, can belong to the project that the user is in.
// Bun would keep a cache of what it loads: Tab writes nothing.
const quiet = "BUN_RUNTIME_TRANSPILER_CACHE_PATH=0";
// Inside double quotes bash does not escape a $ or ` in a file name, so those are left out.
// An alias or a function ph can come after our line: at Tab it gets bash's own completion.
const bash = (short: boolean) => `_pi_hand() {
  local program=\${COMP_WORDS[0]} line
  COMPREPLY=()
  if [[ $program == ph ]] && { alias ph || declare -F ph; } &>/dev/null; then
    compopt -o default 2>/dev/null || :
    return 0
  fi
  if [[ $program == "~/"* ]]; then program=\${HOME-}/\${program:2}; fi
  program=$(type -P -- "$program") || return 0
  [[ $program == /* ]] || return 0
  while IFS= read -r line; do
    COMPREPLY+=("$line")
  done < <(${quiet} "$program" --complete bash "\${COMP_WORDS[@]:1:COMP_CWORD-1}" "$2" 2>/dev/null </dev/null)
  if [[ \${COMPREPLY[0]-} == :files ]]; then
    COMPREPLY=()
    if [[ \${COMP_WORDS[COMP_CWORD]} != *'"'* ]]; then
      compopt -o default || :
    elif compopt -o filenames; then
      while IFS= read -r line; do
        [[ \${line#"$2"} == *[\\$\\\`!]* ]] || COMPREPLY+=("$line")
      done < <(compgen -f -- "$2")
    fi
  else
    compopt -o nosort || :
  fi 2>/dev/null
  return 0
}
complete -F _pi_hand pi-hand${
  short
    ? `
{ alias ph || declare -F ph || complete -p ph; } &>/dev/null ||
  complete -F _pi_hand ph`
    : ""
}`;

// compinit can come before or after this, and so can the user's own ph. At the first prompt
// that is settled. Without compinit nothing happens: it would replace the user's widgets.
const zsh = (short: boolean) => `_pi_hand() {
  emulate -L zsh
  setopt $_comp_options
  local program=\${(Q)words[1]} line tab=$'\\t'
  local -a lines items
  if [[ $program == '~/'* ]]; then program=$HOME/\${program[3,-1]}; fi
  program=$(whence -p -- "$program")
  [[ $program == /* ]] || return 1
  lines=("\${(@f)$(${quiet} "$program" --complete zsh "\${(@Q)words[2,CURRENT-1]}" "\${(Q)PREFIX}" 2>/dev/null </dev/null)}")
  if [[ $lines[1] == :files ]]; then
    _files
    return
  fi
  for line in $lines; do
    if [[ $line == *$tab* ]]; then
      items+=("\${line%%$tab*}:\${line#*$tab}")
    else
      items+=("$line")
    fi
  done
  (( $#items )) && _describe -V pi-hand items
}
_pi_hand_start() {
  emulate -L zsh
  precmd_functions=(\${precmd_functions:#_pi_hand_start})
  unfunction _pi_hand_start
  (( $+functions[compdef] )) || return 0
  compdef _pi_hand pi-hand${
    short
      ? `
  (( $+aliases[ph] || $+functions[ph] || $+_comps[ph] )) || compdef _pi_hand ph`
      : ""
  }
}
precmd_functions+=(_pi_hand_start)`;

const fish = (short: boolean) => `function __pi_hand_complete
    set -l before (commandline -opc)
    set -l word (commandline -ct)
    set -l program $before[1]
    if string match -q -- '~/*' $program
        set program $HOME/(string sub -s 3 -- $program)
    end
    set program (command -s -- $program)[1]
    string match -q -- '/*' $program; or return
    set -e before[1]
    set -l lines (${quiet} $program --complete fish $before "$word" 2>/dev/null </dev/null)
    if test "$lines[1]" = :files
        __fish_complete_path $word
    else
        string join -- \\n $lines
    end
end
complete -c pi-hand -f -k -a '(__pi_hand_complete)'${
  short
    ? `
function __pi_hand_start --on-event fish_prompt
    functions -e __pi_hand_start
    for dir in $fish_complete_path
        test -e $dir/ph.fish; and return
    end
    functions -q ph; or complete -c ph | string length -q
    or complete -c ph -f -k -a '(__pi_hand_complete)'
end`
    : ""
}`;

/** Whether the first ph on PATH is another program. It would be run at Tab. */
function foreign(path: string) {
  for (const dir of path.split(delimiter).filter(isAbsolute)) {
    const file = join(dir, "ph");
    try {
      accessSync(file, constants.X_OK);
      const { size } = statSync(file);
      // A link, or a small script of a package manager.
      return !(
        /^pi-hand(?:\.mjs)?$/u.test(basename(realpathSync(file))) ||
        (size < 16_384 && readFileSync(file, "utf8").includes("pi-hand"))
      );
    } catch {
      // Not in this folder.
    }
  }
  return false;
}
/** How a PowerShell profile calls this pi-hand. Without .cmd: cmd.exe looks for node in the
 * current folder first, which can be a project. An installed ZIP is not on PATH. PowerShell
 * takes curly quotes for straight ones. */
const inProfile = () =>
  existsSync(join(root, "windows/node.txt"))
    ? `& '${join(root, "pi-hand.ps1").replaceAll(/['\u2018-\u201b]/gu, "$&$&")}'`
    : "pi-hand";
const guide = (short: boolean, called: string) =>
  `Tab completion: add the line for your shell to its settings, then open a new one.

  bash   ~/.bashrc                   eval "$(${called} completions bash)"
  zsh    ~/.zshrc                    eval "$(${called} completions zsh)"
  fish   ~/.config/fish/config.fish  ${called} completions fish | source

  PowerShell on Windows: notepad $PROFILE
  ${inProfile()} completions powershell | Out-String | Invoke-Expression

If Windows does not run scripts, $PROFILE does nothing. This allows your own:
  Set-ExecutionPolicy -Scope CurrentUser RemoteSigned

In zsh, completion itself must be on: autoload -Uz compinit && compinit
It works for pi-hand${short ? ", and for ph if that is not an alias, a function or a\ncompletion of your own" : ""}.
pi-hand does not change these files.`;

/** What `--completions` or `--completions=SHELL` prints. */
export function completions(
  option: string,
  called: string = typed,
  path = process.env.PATH ?? "",
) {
  const short = process.platform === "win32" || !foreign(path);
  const scripts = new Map([
    ["bash", bash],
    ["zsh", zsh],
    ["fish", fish],
    ["powershell", () => powershell],
  ]);
  return (
    scripts.get(option.split("=")[1] ?? "")?.(short) ?? guide(short, called)
  );
}
