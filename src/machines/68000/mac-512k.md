# Macintosh 512K

The [original Macintosh board](mac-128k.md) still starts from the same
64 KiB ROM and uses 400 KiB Sony drives. The larger bank decodes two more
address lines. The ROM discovers the capacity during self-test. A write to
`$620000` under the startup overlay now reaches RAM offset `$20000`,
leaving offset zero intact.

```machine
use board from mac-128k
```

```machine
extend components { ram = ram 80000 }
extend map {
    000000 = window 400000 {
        read = firmware mirror 10000 when via.overlay
        read = ram mirror 80000
        write = discard when via.overlay
        write = ram mirror 80000
    }
    600000 = window 200000 {
        read = ram mirror 80000 when via.overlay
        read = unmapped
        write = ram mirror 80000 when via.overlay
        write = discard
    }
}
```

Screen and sound buffers are relative to the top of physical RAM. The VIA
selects the same offsets in the last 128 KiB of either machine. The main
screen starts at `$07A700` and the sound and drive-speed buffer at `$07FD00`.
The original ROM and System 1 still need MFS disks. This configuration does
not add the 512Ke's newer ROM or double-sided drive.
