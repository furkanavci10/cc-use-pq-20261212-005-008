ENTRY(_start)
SECTIONS
{
  . = 0x100000;
  .text : { KEEP(*(.boot)) *(.text*) *(.rodata*) }
  . = ALIGN(4096);
  .data : { *(.data*) }
  .bss : { *(.bss*) *(COMMON) }
  /DISCARD/ : { *(.comment*) *(.note*) *(.eh_frame*) }
}
