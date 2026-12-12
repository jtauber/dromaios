import { macToolboxCatalogue } from "../../site/interactive/mac128k-toolbox.js";

/** Expected layouts, independent of the site's Markdown reader. */
export const finderToolbox = macToolboxCatalogue([
  { opcode: 0xa9a0, name: "_GetResource", arguments: [
    { name: "theType", offset: 2, representation: "resource type" },
    { name: "theID", offset: 0, representation: "resource ID" },
  ], result: { representation: "resource handle", offset: 6 } },
  { opcode: 0xa970, name: "_GetNextEvent", arguments: [
    { name: "eventMask", offset: 4, representation: "hex word" },
    { name: "theEvent", offset: 0, representation: "address of EventRecord" },
  ], result: { representation: "Boolean byte", offset: 6, output: "theEvent" } },
  { opcode: 0xa92c, name: "_FindWindow", arguments: [
    { name: "thePoint", offset: 4, representation: "Point" },
    { name: "theWindow", offset: 0, representation: "address of WindowPtr" },
  ], result: { representation: "window part word", offset: 8, output: "theWindow",
    parts: { 3: "inContent", 4: "inDrag", 6: "inGoAway" } } },
]);
