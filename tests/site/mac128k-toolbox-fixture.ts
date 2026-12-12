import { macToolboxCatalogue } from "../../site/interactive/mac128k-toolbox.js";

/** Expected layouts, independent of the site's Markdown reader. */
export const finderToolbox = macToolboxCatalogue([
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
]);
