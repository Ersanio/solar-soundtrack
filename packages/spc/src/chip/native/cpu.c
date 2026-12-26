/* The processor runs whole instructions as long as they fit before the end of run(). The one that doesn't fit is done
   carefully: each access asks first whether its cycle still belongs to this run. If not, the instruction is left as if
   it hadn't begun, only the bytes that it has read stay in S.part. The next run begins it again, takes those bytes
   from there without touching the bus, and goes on where it had to stop. So run() can end at any cycle, and the SNES
   can write to a port between any two accesses.

   The careful way also does what is too rare to be looked for in every instruction: the waits that $F0 can ask for, and
   programs that lie in $F0-$FF themselves, where the reading of the byte behind an instruction can be noticed. */

/* Registers live in variables of the function while instructions run; `now` is the cycle of the next access. */
#define LOAD_REGISTERS \
  u8 a = S.a, x = S.x, y = S.y, sp = S.sp, psw = S.psw; \
  u16 pc = S.pc; \
  u32 now = S.now; \
  i32 n = psw, z = ~psw & 2, c = psw & 1
#define STORE_REGISTERS \
  S.a = a, S.x = x, S.y = y, S.sp = sp, S.pc = pc; \
  S.psw = (u8)((psw & 0x7c) | (n & 0x80) | (z == 0) << 1 | (c & 1))

#define LONGEST 12 /* cycles: DIV */

/* The first byte of an instruction in a page with something special. One in $F0-$FF is left to runCarefully() */
#define NOT_HERE 0x100
NOINLINE u32 fetchSpecial(u16 pc, u32 now) { return isIo(pc) ? NOT_HERE : readSpecial(pc, now); }

/* Whole instructions, until the next one might not fit before `end` */
static void runWhole(u32 end) {
  LOAD_REGISTERS;
#define READ(at) readMemory((u16)(at), now++)
#define DUMMY(at) readDummy((u16)(at), now++)
#define WRITE(at, value) writeMemory((u16)(at), (u8)(value), now++)
#define FETCH() readMemory(pc++, now++)
#define IDLE() ((void)now++)
#define PEEK() IDLE()
/* The write before this was the instruction's fourth access. If it has switched on the waits, the others need them */
#define MAY_BE_SLOW_NOW(second, third) \
  if (UNLIKELY(S.special)) { \
    S.part[0] = (u8)op, S.part[1] = (second), S.part[2] = (third), S.part[3] = 0; \
    S.partDone = 4; \
    pc = S.opPc; \
    break; \
  }
  while ((i32)(end - now) >= LONGEST && !S.special) {
    S.opPc = pc;
    u32 op = UNLIKELY(isIo(pc) || S.pageFlags[pc >> 8]) ? fetchSpecial(pc, now) : ram[pc];
    pc++, now++;
    switch (op) {
#include "cpu-ops.h"
      case NOT_HERE:
        pc--, now--;
        goto leave;
    }
  }
leave:
#undef READ
#undef DUMMY
#undef WRITE
#undef FETCH
#undef IDLE
#undef PEEK
#undef MAY_BE_SLOW_NOW
  STORE_REGISTERS;
  S.now = now;
}

enum { DO_READ, DO_DUMMY, DO_WRITE, DO_IDLE };

/* How many cycles an access has to wait before its own. [fullsnes] $F0: bits 4 and 5 are for the RAM, 6 and 7 for the
   registers and the boot program. The chapter "SPC700 Waitstates on Internal Cycles" counts for each opcode how many of
   the cycles without an access use bits 6 and 7. Those are the ones that [Bleakley] calls IO, and those where it shows
   the byte behind the instruction use bits 4 and 5, as that byte's reading would. (Three numbers there are larger by one:
   TCALL, BRK and PCALL. PCALL has no third such cycle at all. All three go to the page of the boot program, whose own
   waits may have been counted.)
   No source says in which of its cycles a slow access takes place, nor what a write does that goes to the RAM behind the
   boot program. Here it is the last one, and the time of the RAM. */
static u32 waitsFor(i32 kind, u16 at) {
  static const u8 waits[4] = { 0, 1, 4, 9 };
  i32 slowPart = kind == DO_IDLE || isIo(at) || (at >= 0xffc0 && S.bootOn && kind != DO_WRITE);
  return waits[S.test >> (slowPart ? 6 : 4) & 3];
}

/* One access of an instruction that may not fit. S.partAt counts the accesses of this attempt, S.partDone those that
   have really happened. */
NOINLINE u8 carefulAccess(i32 kind, u16 at, u8 value, u32 end) {
  if (S.partAt < S.partDone) return S.part[S.partAt++];
  if (S.partAt == 0xff) return 0;
  if (S.special & SLOW)
    for (u32 waits = waitsFor(kind, at); S.waited < waits && S.now != end; S.waited++) S.now++;
  if (S.now == end) {
    S.partAt = 0xff; /* no room: whatever follows in this attempt doesn't count */
    return 0;
  }
  S.waited = 0;
  u8 got = 0;
  if (kind == DO_READ) got = readMemory(at, S.now);
  else if (kind == DO_DUMMY) readDummy(at, S.now);
  else if (kind == DO_WRITE) writeMemory(at, value, S.now);
  S.now++;
  S.part[S.partAt++] = got;
  S.partDone = S.partAt;
  return got;
}

/* The rest of an instruction that was begun, or a new one; as much of it as fits */
__attribute__((minsize)) static void runCarefully(u32 end) {
  LOAD_REGISTERS;
  (void)now;
  S.partAt = 0;
  S.opPc = pc;
#define READ(at) carefulAccess(DO_READ, (u16)(at), 0, end)
#define DUMMY(at) carefulAccess(DO_DUMMY, (u16)(at), 0, end)
#define WRITE(at, value) carefulAccess(DO_WRITE, (u16)(at), (u8)(value), end)
#define FETCH() carefulAccess(DO_READ, pc++, 0, end)
#define IDLE() ((void)carefulAccess(DO_IDLE, 0, 0, end))
#define PEEK() DUMMY(pc)
#define MAY_BE_SLOW_NOW(second, third)
  u8 op = FETCH();
  if (S.partAt != 0xff) {
    switch (op) {
#include "cpu-ops.h"
    }
  }
#undef READ
#undef DUMMY
#undef WRITE
#undef FETCH
#undef IDLE
#undef PEEK
#undef MAY_BE_SLOW_NOW
  if (S.partAt == 0xff) {
    S.special &= ~STOPPED; /* it is set after the last cycle of STOP */
    return;
  }
  STORE_REGISTERS;
  S.partDone = 0;
}

static void runCpu(u32 end) {
  while (S.now != end) {
    if (S.special & STOPPED) {
      S.now = end;
    } else if (S.partDone || S.special || end - S.now < LONGEST || isIo(S.pc)) {
      runCarefully(end);
    } else {
      runWhole(end);
    }
  }
}
