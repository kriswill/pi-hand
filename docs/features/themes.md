# Themes

Choose light or dark, a highlight color, and whether things move.

## Turn it on

pi-hand follows your terminal’s light or dark colors by default. `/theme` changes that, and your choice is saved.

## Use it

| Type in a session | What it does |
| --- | --- |
| `/theme` | opens the menu |
| `/theme light`, `/theme dark` | always uses that one |
| `/theme system` | follows the terminal again |
| `/theme violet` | sets the highlight; also tangerine, blue, teal, green and rose |
| `/theme #3f5eaa` | sets a color of your own |

For less motion or no color, start pi-hand like this in Bash:

```sh
PI_HAND_REDUCED_MOTION=1 pi-hand
NO_COLOR=1 pi-hand
```

## More

- [Back to the README](../../README.md)
- [Theme and highlight](../CLIENT.md#theme-and-highlight): more ways to write a color, and where it is saved
- [Activity and motion](../CLIENT.md#activity-and-motion): what moves, and when
