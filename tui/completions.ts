// The scripts that `ph completions SHELL` prints. They hold no list of anything: at Tab
// they ask the program that was typed, so they fit every later version.
import {
  accessSync,
  constants,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { basename, delimiter, isAbsolute, join } from "node:path";
import { typed } from "./words.ts";

// All three run only a program with an absolute path. A relative one, such as ./pi-hand or
// a relative folder in PATH, can belong to the project that the user is in.
// Bun would keep a cache of what it loads: Tab writes nothing.
const quiet = "BUN_RUNTIME_TRANSPILER_CACHE_PATH=0";
const bash = (names: string) => `_pi_hand() {
  local program=\${COMP_WORDS[0]} line
  COMPREPLY=()
  if [[ $program == "~/"* ]]; then program=$HOME/\${program:2}; fi
  program=$(type -P -- "$program")
  [[ $program == /* ]] || return 0
  while IFS= read -r line; do
    COMPREPLY+=("$line")
  done < <(${quiet} "$program" --complete bash "\${COMP_WORDS[@]:1:COMP_CWORD-1}" "$2" 2>/dev/null </dev/null)
  if [[ \${COMPREPLY[0]-} == :files ]]; then
    COMPREPLY=()
    compopt -o default
  else
    compopt -o nosort
  fi 2>/dev/null
  return 0
}
complete -F _pi_hand ${names}`;

// compinit can come before or after this, or never. At the first prompt that is settled.
const zsh = (names: string) => `_pi_hand() {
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
  precmd_functions=(\${precmd_functions:#_pi_hand_start})
  if (( ! $+functions[compdef] )); then
    autoload -Uz compinit
    compinit -i -D
  fi
  compdef _pi_hand ${names}
  unfunction _pi_hand_start
}
precmd_functions+=(_pi_hand_start)`;

const fish = (names: string) => `function __pi_hand_complete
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
for name in ${names}
    complete -c $name -f -k -a '(__pi_hand_complete)'
end`;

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
const guide = (called: string) =>
  `Tab completion: add the line for your shell to its settings, then open a new one.

  bash   ~/.bashrc                   eval "$(${called} completions bash)"
  zsh    ~/.zshrc                    eval "$(${called} completions zsh)"
  fish   ~/.config/fish/config.fish  ${called} completions fish | source

It works for pi-hand and ph. pi-hand does not change these files.`;

/** What `--completions` or `--completions=SHELL` prints. */
export function completions(
  option: string,
  called: string = typed,
  path = process.env.PATH ?? "",
) {
  const names =
    process.platform !== "win32" && foreign(path) ? "pi-hand" : "pi-hand ph";
  const scripts = new Map([
    ["bash", bash],
    ["zsh", zsh],
    ["fish", fish],
  ]);
  return scripts.get(option.split("=")[1] ?? "")?.(names) ?? guide(called);
}
