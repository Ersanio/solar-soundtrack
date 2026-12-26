/* What the processor sees when it reads and writes: RAM, the registers at $F0-$FF, the timers, the boot ROM's place.

   The DSP doesn't run along with every cycle. It is brought up to date (catchUp) only when the difference could be
   noticed: before the program reads or writes a register of the DSP, reads or writes where the echo is written, or
   writes into RAM that the DSP may read. Songs write mostly to the first two pages ($00-$1FF: variables and stack),
   which the DSP hardly ever reads; those writes go into a journal instead (dsp.c). */

enum { PAGE_ECHO = 1, PAGE_BOOT = 2, PAGE_LOG_READ = 4, PAGE_LOG_WRITE = 8 };

/* Addresses whose reads and writes are logged: bit 0 reads, bit 1 writes */
static u8 watched[0x10000];

/* The DSP does its step of a cycle, then the processor has its access: so after this, `now` can have it */
INLINE void catchUp(u32 now) {
  if (S.dspNow != now + 1) dspRun(now + 1);
}

/* Marks the pages that the echo may write: with the length and the address that are used now, and with those that the
   registers say, because they can come into use at any time. */
static void flagEchoPages(void) {
  for (i32 page = 0; page < 256; page++) S.pageFlags[page] &= ~PAGE_ECHO;
  if (S.holdEcho || (S.noEchoWrite && S.reg[FLG] & FLG_NO_ECHO_WRITES)) return;
  i32 length = (S.reg[EDL] & 15) << 11;
  if (S.echoLength > length) length = S.echoLength;
  /* the offset can still be behind a length that has just become shorter */
  if (S.echoOffset + 4 > length) length = S.echoOffset + 4;
  for (i32 at = 0; at < length; at += 0x100) {
    S.pageFlags[(S.esa + (at >> 8)) & 0xff] |= PAGE_ECHO;
    S.pageFlags[(S.reg[ESA] + (at >> 8)) & 0xff] |= PAGE_ECHO;
    S.pageFlags[(S.echoPtr >> 8) & 0xff] |= PAGE_ECHO;
  }
}

/* ---- timers

   [Anomie] steps 0 and 16: the common clock ticks every 16 cycles for timer 2 and every 128 for the others, in step
   with the DSP. [thread]: only the change of an enable bit from 0 to 1 sets divider and output to 0. The divider
   counts up and is compared after each count, so a target that is set below it is reached only after 256.
   [fullsnes]: a target of 0 means 256; the output has 4 bits and reading sets it to 0. */
NOINLINE void runTimer(i32 i, u32 now) {
  i32 shift = i == 2 ? 4 : 7;
  u32 ticks = ((now + S.clockPhase) >> shift) - ((S.timer[i].last + S.clockPhase) >> shift);
  ticks &= 0xffffffffu >> shift; /* `now` may have wrapped */
  S.timer[i].last = now;
  if (!S.timer[i].on || S.test & 1 || !(S.test & 8)) return;
  u32 left = (u8)(S.timer[i].target - S.timer[i].count);
  if (left == 0) left = 256;
  if (ticks < left) {
    S.timer[i].count = (u8)(S.timer[i].count + ticks);
    return;
  }
  ticks -= left;
  u32 period = S.timer[i].target ? S.timer[i].target : 256;
  S.timer[i].out = (u8)((S.timer[i].out + 1 + ticks / period) & 15);
  S.timer[i].count = (u8)(ticks % period);
}

/* ---- registers of the DSP */

/* A write that happens now. `pc`: the instruction that did it */
static void setDspRegister(u8 r, u8 value, u16 pc) {
  S.reg[r] = value;
  switch (r) {
    case KON:
      S.konWritten = value;
      for (i32 n = 0; n < 8; n++) if (value >> n & 1) S.konPc[n] = pc;
      return;
    case KOFF:
      for (i32 n = 0; n < 8; n++) if (value >> n & 1) S.koffPc[n] = pc;
      return;
    case ENDX: /* "Any write to this register will clear ALL bits"; also those that are on their way, see S5-S7 */
      S.reg[ENDX] = S.endxNext = 0;
      return;
    case FLG: case ESA: case EDL:
      flagEchoPages();
      return;
  }
  /* A write in the two cycles before the DSP's own value arrives wins: [Anomie] VxENVX, VxOUTX */
  if ((r & 15) == ENVX) S.envxNext = value;
  if ((r & 15) == OUTX) S.outxNext = value;
}

/* ---- $F0-$FF, [fullsnes] "SNES APU SPC700 I/O Ports" */

static u8 readIo(u16 a, u32 now) {
  switch (a & 15) {
    case 0x2: return S.dspAddr;
    case 0x3: catchUp(now); return S.reg[S.dspAddr & 0x7f];
    case 0x4: case 0x5: case 0x6: case 0x7: return S.portIn[a & 3];
    case 0x8: case 0x9: return ram[a]; /* nothing is connected: they keep what was written */
    case 0xd: case 0xe: case 0xf: {
      i32 i = (a & 15) - 0xd;
      runTimer(i, now);
      u8 out = S.timer[i].out;
      S.timer[i].out = 0;
      return out;
    }
  }
  return 0; /* can only be written */
}

static void writeIo(u16 a, u8 value, u32 now) {
  switch (a & 15) {
    case 0x0:
      for (i32 i = 0; i < 3; i++) runTimer(i, now);
      S.test = value;
      S.special = (S.special & ~SLOW) | (value & 0xf0 ? SLOW : 0); /* cpu.c makes the waits */
      break;
    case 0x1:
      for (i32 i = 0; i < 3; i++) {
        runTimer(i, now);
        u8 on = value >> i & 1;
        if (on && !S.timer[i].on) S.timer[i].count = S.timer[i].out = 0;
        S.timer[i].on = on;
      }
      if (value & 0x10) S.portIn[0] = S.portIn[1] = 0;
      if (value & 0x20) S.portIn[2] = S.portIn[3] = 0;
      S.bootOn = value >> 7;
      S.control = value;
      if (S.bootOn && S.hasBoot) S.pageFlags[0xff] |= PAGE_BOOT;
      else S.pageFlags[0xff] &= ~PAGE_BOOT;
      break;
    case 0x2: S.dspAddr = value; break;
    case 0x3:
      if (S.dspAddr >= 0x80) break; /* read-only mirrors of $00-$7F */
      catchUp(now);
      if (S.logDsp) logEntry(now, LOG_DSP_WRITE, S.dspAddr, value, S.opPc);
      setDspRegister(S.dspAddr, value, S.opPc);
      break;
    case 0x4: case 0x5: case 0x6: case 0x7: S.portOut[a & 3] = value; break;
    case 0xa: case 0xb: case 0xc:
      runTimer((a & 15) - 0xa, now);
      S.timer[(a & 15) - 0xa].target = value;
      break;
  }
}

/* ---- the processor's accesses */

INLINE i32 isIo(u16 a) { return (a & 0xfff0) == 0x00f0; }

NOINLINE u8 readSpecial(u16 a, u32 now) {
  u8 value;
  if (isIo(a)) {
    value = readIo(a, now);
  } else {
    u8 flags = S.pageFlags[a >> 8];
    if (flags & PAGE_ECHO) catchUp(now);
    value = flags & PAGE_BOOT && a >= 0xffc0 ? S.boot[a - 0xffc0] : ram[a];
  }
  if (S.logReads && watched[a] & 1) logEntry(now, LOG_READ, a, value, S.opPc);
  return value;
}

NOINLINE void writeSpecial(u16 a, u8 value, u32 now) {
  if (S.logWrites && watched[a] & 2) logEntry(now, LOG_WRITE, a, value, S.opPc);
  if (isIo(a)) writeIo(a, value, now);
  if (!(S.test & 2)) return;                                          /* RAM is read-only */
  if (a >= JOURNAL_PAGES || S.pageFlags[a >> 8] & PAGE_ECHO || journaled == JOURNAL) catchUp(now);
  else if (S.dspNow != now + 1) journalWrite(a, now);
  ram[a] = value; /* [fullsnes]: writes to $F0-$FF also go to the RAM behind them */
}

INLINE u8 readMemory(u16 a, u32 now) {
  if (UNLIKELY(isIo(a) || S.pageFlags[a >> 8])) return readSpecial(a, now);
  return ram[a];
}
/* Only the timers' outputs notice being read */
INLINE void readDummy(u16 a, u32 now) {
  if (UNLIKELY((u16)(a - 0xfd) < 3)) readIo(a, now);
}

INLINE void writeMemory(u16 a, u8 value, u32 now) { writeSpecial(a, value, now); }
