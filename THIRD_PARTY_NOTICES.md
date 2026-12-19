# Third-party notices

[pi-hand](https://github.com/kriswill/pi-hand) is an independent project. Its own code is distributed under the [MIT license](LICENSE.md). The upstream notices below apply to their respective works. No affiliation or endorsement by Microsoft, Earendil or the upstream projects is implied.

## Microsoft FreeHand

[Microsoft FreeHand](https://github.com/microsoft/FreeHand) inspired pi-hand's interaction design, visual language, Bash-first workflow and approach to model-managed working context. In particular, pi-hand adapts the conversation timeline and context-edit animation for Pi's terminal interface. This attribution preserves the [upstream MIT notice](https://github.com/microsoft/FreeHand/blob/main/LICENSE) for those adaptations. FreeHand is not a runtime dependency.

FreeHand's [third-party notices](https://github.com/microsoft/FreeHand/blob/main/THIRD_PARTY_NOTICES.md) describe its icons, model catalog and Python compaction implementation. Those assets and that implementation are not distributed with pi-hand; pi-hand uses Pi's own compaction engine.

```text
MIT License

Copyright (c) Microsoft Corporation.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Pi

[Pi](https://github.com/earendil-works/pi) provides the agent runtime, RPC protocol, extension APIs and terminal components (`@earendil-works/pi-coding-agent` and `@earendil-works/pi-tui`). [Upstream license, v1.10.0](https://github.com/earendil-works/pi/blob/v1.10.0/LICENSE).

```text
MIT License

Copyright (c) 2026 Earendil Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## TypeBox

[TypeBox](https://github.com/sinclairzx81/typebox) provides the tool schema definitions. This notice comes from `typebox` 1.3.27.

```text
TypeBox

The MIT License (MIT)

Copyright (c) 2017-2026 Haydn Paterson

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in
all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN
THE SOFTWARE.
```

Pi, TypeBox and their transitive dependencies are installed separately. Their own license and notice files continue to apply.

## Compiled frontend packages only

The optional `@kriswill/pi-hand-<platform>-<arch>` packages embed [Bun 1.5.0](https://github.com/oven-sh/bun/tree/9749a871ac9f4fec0bc51eea60116890314e5e37) (MIT) and its linked libraries, including JavaScriptCore and parts of WebKit (LGPL). Each platform package includes the upstream `BUN-LICENSE.md` with library-specific information and Bun's relinking instructions. This project's MIT license does not replace these terms.

The corresponding patched [WebKit source](https://github.com/oven-sh/WebKit/tree/98ba5155977261a0fdb17431816ab17b7fff031b) is pinned by Bun's `scripts/build/deps/webkit.ts`. To replace the runtime, build the matching Bun checkout with your modified WebKit as described in `BUN-LICENSE.md`. The platform tarball includes `native.js`, the exact first-party input to the standalone compiler. With a rebuilt Bun for the destination system, recompile it in the extracted directory:

```sh
bun build --compile --compile-executable-path=/absolute/path/to/rebuilt/bun --no-compile-autoload-dotenv --no-compile-autoload-bunfig --compile-autoload-package-json native.js --outfile=pi-hand
```

Use `pi-hand.exe` on Windows. The public build adds `--trim`; it is optional when relinking. Update the local platform manifest's `piHandNative.bytes` to the resulting executable length and use that directory in place of the installed platform dependency. Run via the `pi-hand` wrapper, which supplies the installed Pi peers and interpreter paths.
