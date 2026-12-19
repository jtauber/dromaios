import { fileTraps } from "./mac128k-file-fixture.js";
import { macTrapCatalogue } from "../../site/interactive/mac128k-toolbox.js";

const styles = ["bold", "italic", "underline", "outline", "shadow", "condense", "extend"];
const pascal = {
  arguments: [{ name: "s", offset: 0, size: 4, representation: "text pointer" }],
  text: { pointer: 0, stackBytes: 4, styles },
} as const;
const range = {
  arguments: [
    { name: "textBuf", offset: 4, size: 4, representation: "text pointer" },
    { name: "firstByte", offset: 2, size: 2, representation: "signed word" },
    { name: "byteCount", offset: 0, size: 2, representation: "signed word" },
  ],
  text: { pointer: 4, range: { firstByte: 2, byteCount: 0 }, stackBytes: 8, styles },
} as const;

/** Expected layouts, independent of the site's Markdown reader. */
export const finderToolbox = macTrapCatalogue([
  { opcode: 0xa884, name: "_DrawString", ...pascal },
  { opcode: 0xa885, name: "_DrawText", ...range },
  { opcode: 0xa886, name: "_TextWidth", ...range, result: { representation: "signed width in pixels", offset: 8 } },
  { opcode: 0xa88c, name: "_StringWidth", ...pascal, result: { representation: "signed width in pixels", offset: 4 } },
  { opcode: 0xa8a2, name: "_PaintRect", arguments: [
    { name: "r", offset: 0, size: 4, representation: "address of Rect",
      drawing: { role: "Paint", bitmap: "portBits", pattern: "pnPat" } },
  ] },
  { opcode: 0xa8a5, name: "_FillRect", arguments: [
    { name: "r", offset: 4, size: 4, representation: "address of Rect",
      drawing: { role: "Fill", bitmap: "portBits", pattern: "pat" } },
    { name: "pat", offset: 0, size: 4, representation: "address of Pattern" },
  ] },
  { opcode: 0xa8ec, name: "_CopyBits", arguments: [
    { name: "srcBits", offset: 18, size: 4, representation: "address of BitMap" },
    { name: "dstBits", offset: 14, size: 4, representation: "address of BitMap" },
    { name: "srcRect", offset: 10, size: 4, representation: "address of Rect",
      drawing: { role: "Source", bitmap: "srcBits", pattern: null } },
    { name: "dstRect", offset: 6, size: 4, representation: "address of Rect",
      drawing: { role: "Destination", bitmap: "dstBits", pattern: null } },
    { name: "mode", offset: 4, size: 2, representation: "source mode",
      modes: { 0: "srcCopy", 1: "srcOr", 2: "srcXor", 3: "srcBic", 4: "notSrcCopy", 5: "notSrcOr", 6: "notSrcXor", 7: "notSrcBic" } },
    { name: "maskRgn", offset: 0, size: 4, representation: "region handle" },
  ] },
  { opcode: 0xa9a0, name: "_GetResource", arguments: [
    { name: "theType", offset: 2, size: 4, representation: "resource type" },
    { name: "theID", offset: 0, size: 2, representation: "resource ID" },
  ], result: { representation: "resource handle", offset: 6 } },
  { opcode: 0xa970, name: "_GetNextEvent", arguments: [
    { name: "eventMask", offset: 4, size: 2, representation: "hex word" },
    { name: "theEvent", offset: 0, size: 4, representation: "address of EventRecord" },
  ], result: { representation: "Boolean byte", offset: 6, output: "theEvent" } },
  { opcode: 0xa92c, name: "_FindWindow", arguments: [
    { name: "thePoint", offset: 4, size: 4, representation: "Point" },
    { name: "theWindow", offset: 0, size: 4, representation: "address of WindowPtr" },
  ], result: { representation: "window part word", offset: 8, output: "theWindow",
    parts: { 3: "inContent", 4: "inDrag", 6: "inGoAway" } } },
  { opcode: 0xa91e, name: "_TrackGoAway", arguments: [
    { name: "theWindow", offset: 4, size: 4, representation: "WindowPtr" },
    { name: "thePoint", offset: 0, size: 4, representation: "Point" },
  ], result: { representation: "Boolean byte", offset: 8 } },
  { opcode: 0xa92d, name: "_CloseWindow", arguments: [
    { name: "theWindow", offset: 0, size: 4, representation: "WindowPtr" },
  ] },
  { opcode: 0xa925, name: "_DragWindow", arguments: [
    { name: "theWindow", offset: 8, size: 4, representation: "WindowPtr" },
    { name: "startPt", offset: 4, size: 4, representation: "Point" },
    { name: "boundsRect", offset: 0, size: 4, representation: "address of Rect" },
  ] },
  { opcode: 0xa91b, name: "_MoveWindow", arguments: [
    { name: "theWindow", offset: 6, size: 4, representation: "WindowPtr" },
    { name: "hGlobal", offset: 4, size: 2, representation: "signed word" },
    { name: "vGlobal", offset: 2, size: 2, representation: "signed word" },
    { name: "front", offset: 0, size: 2, representation: "Boolean byte" },
  ] },
], fileTraps);
