# herdr

Start pi-hand from the + menu of the herdr app, with its own icon.

## Turn it on

From the release after 0.7.1, run this on the computer where the herdr app runs. Start the app once before.

```sh
pi-hand setup herdr
```

It shows what it will change. Type `yes` to go on.

## Use it

- **Start pi-hand:** open the + menu in herdr and choose pi-hand.
- **Use the icon elsewhere:** `pi-hand icon` prints where the picture is.
- **Take it out again:** remove `pi-hand` from `programs.json` in `~/.config/herdr-app`.

If pi-hand is not in the menu, check that the app can find the command `pi-hand`.

## More

- [Back to the README](../../README.md)
- [The herdr app](../CLIENT.md#the-herdr-app): which files change, and doing it by hand
