// This grammar describes syntax for editing. CPU state descriptions and the
// TypeScript machine parser remain responsible for semantic validation.
module.exports = grammar({
  name: 'dromaios_machine',

  extras: $ => [/\s/, $.comment],

  rules: {
    source_file: $ => repeat(choice(
      $.part_header,
      $.use_part,
      $.extension,
      $.switches_declaration,
      $.ram_declaration,
      $.cpu_declaration,
      $.memory_block,
      $.end_declaration,
      $.components_block,
      $.memory_connection,
      $.map_block,
      $.image_block,
      $.external_image,
      $.ports_block,
      $.reset_block,
      $.clock_declaration,
    )),

    part_header: $ => seq('part', $.part_name),
    use_part: $ => seq('use', $.part_name, 'from', $.chapter_name),
    part_name: _ => /[a-z][a-z0-9-]*/,
    chapter_name: _ => /[a-z0-9]+(?:-[a-z0-9]+)*/,
    extension: $ => seq('extend', choice(
      $.components_block, $.ports_block,
      seq('map', '{', repeat(choice($.map_entry, $.unmapped_value)), '}'),
      seq('reset', '{', repeat($.component_name), '}'),
    )),
    switches_declaration: $ => seq('switches', $.component_name, '=', $.number),

    ram_declaration: $ => seq('ram', field('size', $.number)),
    cpu_declaration: $ => seq('cpu', field('model', $.cpu_model), $.state_block),
    // Model names are identifiers even when their spelling contains only digits.
    cpu_model: _ => /[a-zA-Z0-9_]+/,
    state_block: $ => seq('{', repeat(choice($.assignment, $.state_group)), '}'),
    state_group: $ => seq(field('name', $.field_name), $.state_block),
    assignment: $ => seq(field('name', $.field_name), '=', field('value', choice(
      $.number, $.boolean, $.named_value, $.number_array,
    ))),
    field_name: _ => /[a-zA-Z_][a-zA-Z0-9_]*/,
    number_array: $ => seq('[', repeat($.number), ']'),
    boolean: _ => choice('true', 'false'),
    // Named values must contain a non-hex letter (or underscore), making them
    // distinct from bare numbers without splitting false or fault into fa + ... .
    number: _ => token(choice(
      /0[xX][0-9a-fA-F]+/,
      /\$[0-9a-fA-F]+/,
      /[0-9][0-9a-fA-F]*[hH]/,
      /[0-9a-fA-F]+/,
    )),
    named_value: _ => token(choice(
      /[g-zG-Z_][a-zA-Z0-9_]*/,
      /[a-fA-F][a-fA-F0-9]*[g-zG-Z_][a-zA-Z0-9_]*/,
    )),

    memory_block: $ => seq('memory', field('address', $.number), $.byte_block),
    byte_block: $ => seq('{', repeat(choice($.byte, $.invalid_byte)), '}'),
    byte: _ => /[0-9a-fA-F]{2}/,
    // Keep malformed byte atoms whole instead of colouring FF00 as two bytes.
    // The application parser reports the error; editing can continue past it.
    invalid_byte: _ => /[^\s{}=\[\]/]+/,
    end_declaration: $ => seq('end', field('address', $.number)),

    components_block: $ => seq('components', '{', repeat($.component_declaration), '}'),
    component_declaration: $ => seq(field('name', $.component_name), '=', choice(
      seq(field('kind', $.storage_kind), field('size', $.number)),
      field('kind', $.device_kind),
    )),
    storage_kind: _ => choice('ram', 'rom'),
    device_kind: _ => /[a-z][a-z0-9]*(?:-[a-z0-9]+)*/,
    component_name: _ => /[a-z][a-z0-9_]*/,
    memory_connection: $ => seq('memory', '=', $.component_name),
    map_block: $ => seq('map', field('size', $.number), '{', repeat(choice($.map_entry, $.unmapped_value)), '}'),
    unmapped_value: $ => seq('unmapped', '=', $.number),
    map_entry: $ => seq(field('address', $.number), '=', choice($.component_name, $.memory_window), optional(seq('stride', $.number))),
    memory_window: $ => seq('window', field('size', $.number), '{', repeat($.memory_route), '}'),
    memory_route: $ => seq(choice('read', 'write'), '=', choice(
      'discard', 'unmapped', seq($.component_name, optional(seq('offset', $.number)), optional(seq('mirror', $.number))),
    ), optional(seq('when', $.device_view, repeat(seq('and', $.device_view))))),
    device_view: $ => seq($.component_name, '.', $.field_name),
    image_block: $ => seq('image', $.component_name, field('address', $.number), $.byte_block),
    external_image: $ => seq('image', $.component_name, 'external', choice(
      seq('sha256', $.digest), seq('match', field('address', $.number), $.byte_block),
    )),
    digest: _ => /[0-9a-fA-F]{64}/,
    ports_block: $ => seq('ports', '{', repeat(choice($.port_binding, $.unmapped_value)), '}'),
    port_binding: $ => seq(
      field('direction', choice('in', 'out')), field('port', $.number),
      optional(seq('mask', field('mask', $.number))), '=',
      $.component_name, field('address', choice($.number, 'high')),
    ),
    reset_block: $ => seq(choice('reset', 'reset-devices'), '{', repeat($.component_name), '}'),
    clock_declaration: $ => seq('clock', choice('cpu', 'board'), optional(seq($.frequency, $.frequency_unit)), optional(seq('{', repeat($.component_name), '}'))),
    frequency: _ => /[0-9]+(\.[0-9]+)?/,
    frequency_unit: _ => choice('Hz', 'kHz', 'MHz'),

    comment: _ => token(seq('//', /[^\r\n]*/)),
  },
});
