import {
  Container,
  truncateToWidth,
  wrapTextWithAnsi,
} from "@earendil-works/pi-tui";
import { inlineMarker, maxImageBytes } from "./input.ts";
import { clean, image, lines } from "./view.ts";
import type { Picture } from "./view.ts";

export type Attachment = { picture: Picture; id: number; name: string };
const bytes = ({ data }: Picture) => Buffer.byteLength(data, "base64");

// Keep the editor text independent of the display markers. Snapshot a draft
// by reference to the immutable list, not by copying its image buffers.
export class Attachments {
  readonly panel = new Container();
  private next = 1;
  private items: ReadonlyArray<Attachment> = [];
  constructor(private editor: { marker: string; shellMode?: string }) {}
  get current() {
    return this.items;
  }
  get count() {
    return this.items.length;
  }

  add(picture: Picture, name: string) {
    if (this.count >= 4) {
      throw Error(
        "Four images maximum. /detach and a number removes one, /detach all.",
      );
    }
    if (
      this.items.reduce(
        (total, i) => total + bytes(i.picture),
        bytes(picture),
      ) > maxImageBytes
    ) {
      throw Error(
        "Attachments exceed 10 MiB total. /detach and a number removes one, /detach all.",
      );
    }
    this.show([...this.items, { picture, name, id: this.next++ }]);
  }

  remove(id: number) {
    const rest = this.items.filter((item) => item.id !== id);
    if (rest.length === this.count) {
      return false;
    }
    this.show(rest);
    return true;
  }

  show(items: ReadonlyArray<Attachment> = []) {
    this.items = items;
    const marker = items.map(({ id }) => `[Image #${id}]`).join(" ");
    this.editor.marker = marker;
    this.panel.clear();
    const last = items.at(-1);
    if (!last) {
      return;
    }
    // Show only the latest thumbnail: four full previews can displace the editor.
    this.panel.addChild(image(last.picture, 6));
    this.panel.addChild(
      lines((width) => {
        const list = items.map(({ id }) => `#${id}`).join(" ");
        // Numbers go on after a removal, so the only one can be #2.
        const which = items.length > 1 ? ` ${last.id}` : "";
        const caption = ` Attached: ${clean(last.name)} · /detach${which} to remove`;
        if (!this.editor.shellMode && inlineMarker(width, marker)) {
          return [truncateToWidth(caption, width)];
        }
        const ids = items.length > 1 || marker.length > width ? list : marker;
        if (ids.length + 15 > width) {
          return wrapTextWithAnsi(ids, width);
        }
        return [truncateToWidth(`${ids}${caption}`, width)];
      }),
    );
  }
}
