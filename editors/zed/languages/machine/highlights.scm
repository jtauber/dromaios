[
  "part" "use" "from" "extend" "switches"
  "cpu" "memory" "end" "components" "map" "image"
  "ports" "in" "out" "mask" "high" "reset" "reset-devices" "unmapped" "external" "sha256" "match" "clock" "board"
  "window" "read" "write" "discard" "offset" "mirror" "stride" "when" "and"
] @keyword
(ram_declaration "ram" @keyword)

(part_name) @type
(chapter_name) @module
(cpu_model) @type
(storage_kind) @type
(device_kind) @type
(field_name) @property
(state_group name: (field_name) @keyword)
(component_name) @variable
(number) @number
(frequency) @number
(frequency_unit) @type
(digest) @string
(byte) @number
(boolean) @boolean
(named_value) @constant
(comment) @comment
"=" @operator
["{" "}" "[" "]"] @punctuation.bracket

"." @punctuation.delimiter
