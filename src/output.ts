import { randomUUID } from "node:crypto";
import { closeSync, openSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { headTail } from "./head-tail.ts";

const budget = 40_000;
// A UTF-8 code point occupies at most four bytes. Past this threshold even
// all-astral text must overflow. Keep cuts well inside the omitted middle.
const windowBytes = budget * 4;

export class ShellOutput {
  private readonly first = Buffer.allocUnsafe(windowBytes);
  private length = 0;
  private readonly last = Buffer.allocUnsafe(windowBytes);
  private cursor = 0;
  private file?: { fd: number; path: string };
  private error?: string;

  constructor(private readonly directory = tmpdir()) {}

  private save(data: Buffer) {
    if (this.error) {
      return;
    }
    try {
      if (!this.file) {
        const path = join(this.directory, `pi-hand-${randomUUID()}.log`);
        this.file = { fd: openSync(path, "wx", 0o600), path };
      }
      // Synchronous writes apply backpressure instead of queuing unbounded buffers.
      writeFileSync(this.file.fd, data);
    } catch (error) {
      this.error = String(error);
    }
  }

  append(chunk: Buffer) {
    const before = this.length;
    this.length += chunk.length;
    if (before < windowBytes) {
      chunk.copy(this.first, before);
      if (this.length <= windowBytes) {
        return;
      }
    }
    if (before <= windowBytes) {
      this.save(this.first);
      this.first.copy(this.last);
      chunk = chunk.subarray(windowBytes - before);
    }
    this.save(chunk);
    // Circular suffix buffer; a large input chunk can replace the entire suffix.
    const end = chunk.subarray(-windowBytes);
    const copied = end.copy(this.last, this.cursor);
    end.copy(this.last, 0, copied);
    this.cursor = (this.cursor + end.length) % windowBytes;
  }

  private close(cancelled: boolean) {
    if (this.file) {
      try {
        closeSync(this.file.fd);
      } catch (error) {
        this.error = String(error);
      }
      if (this.error || cancelled) {
        try {
          unlinkSync(this.file.path);
        } catch (error) {
          this.error = `${this.error ?? "Cancelled"}; cleanup failed: ${String(error)}`;
        }
      }
    }
  }
  finish(cancelled = false) {
    const prefix = this.first.toString(
      "utf8",
      0,
      Math.min(this.length, windowBytes),
    );
    const large = this.length > windowBytes;
    const sample = large
      ? prefix +
        Buffer.concat([
          this.last.subarray(this.cursor),
          this.last.subarray(0, this.cursor),
        ]).toString("utf8")
      : prefix;
    const text = headTail(sample, budget);
    if (!large && text !== sample && !cancelled) {
      this.save(this.first.subarray(0, this.length));
    }
    this.close(cancelled);
    const path = !cancelled && !this.error ? this.file?.path : undefined;
    return { text, path, error: this.error };
  }
}
