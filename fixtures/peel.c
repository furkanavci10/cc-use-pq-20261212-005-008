/* Bench electronics used for repeatable commissioning, no host services. */
typedef unsigned int u32;
typedef unsigned char u8;
__asm__(
    ".section .boot,\"a\"\n"
    ".align 4\n.long 0x1badb002,3,-(0x1badb002+3)\n"
    ".text\n.global _start\n_start:\n"
    "mov $0x90000,%esp\n"
    "push %ebx\n"
    "call measure\n"
    "hlt\n"
);
#define STAGE __attribute__((noinline,noclone,used))
static volatile u32 total, count, baseline, previous;
static u32 hash = 2166136261u;

static void emit(u32 word) {
    for (int n = 0; n < 4; n++) {
        u8 c = word;
        __asm__ volatile("outb %0,$0xe9" : : "a"(c));
        hash = (hash ^ c) * 16777619u;
        word >>= 8;
    }
}
static void halt(u32 code) {
    __asm__ volatile("outl %0,%1" : : "a"(code), "d"((unsigned short)0xf4));
}
STAGE u32 settle(u32 value) {
    total += value;
    count++;
    baseline = (total + count / 2) / count;
    return value;
}
STAGE u32 contact(u32 value) {
    previous = value - baseline;
    return previous;
}
STAGE u32 floor_zero(void) {
    previous = 0;
    return previous;
}
STAGE u32 overrange(void) {
    previous = 3072;
    return previous;
}
STAGE u32 stale(void) {
    return previous;
}
STAGE u32 release_grip(void) {
    previous = 0;
    return previous;
}
STAGE void record(u32 i, u32 t, u32 x, u32 load) {
    emit(i);
    emit(t);
    emit(x);
    emit(load);
}
STAGE void finish(u32 n) {
    emit(n);
    emit(hash);
    halt(0);
}
void measure(const u32 *info) {
    if (!(info[0] & 8) || info[5] != 1) {
        halt(1);
        return;
    }
    const u32 *mod = (const u32 *)info[6];
    const u32 *input = (const u32 *)mod[0];
    u32 rows = input[1];
    if (input[0] != 0x314c4550 || !rows || rows > 2048 ||
        mod[1]-mod[0] != 8 + rows*16) {
        halt(2);
        return;
    }
    emit(0x31475250);
    for (u32 i = 0; i < rows; i++) {
        const u32 *r = input + 2 + 4*i;
        u32 y;
        if (r[3] == 0)
            y = settle(r[2]);
        else if (r[3] == 2)
            y = release_grip();
        else if (r[3] == 3)
            y = stale();
        else if (r[2] <= baseline)
            y = floor_zero();
        else if (r[2]-baseline > 3072)
            y = overrange();
        else
            y = contact(r[2]);
        record(i, r[0], r[1], y);
    }
    finish(rows);
}
