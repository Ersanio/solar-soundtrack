/* The chip as one file for the compiler, and what the page can call. own-chip.ts is the other side. */
#include "chip.h"
#include "gauss.h"
#include "dsp.c"
#include "smp.c"
#include "cpu.c"

#define STATE_SIZE ((u32)__builtin_offsetof(Chip, pageFlags))

/* Places in the memory that both sides use */
u8 *EXPORT(ram)(void) { return ram; }
u8 *EXPORT(registers)(void) { return S.reg; }
u8 *EXPORT(boot)(void) { return S.boot; }
u8 *EXPORT(state)(void) { return (u8 *)&S; }
u32 EXPORT(stateSize)(void) { return STATE_SIZE; }
i16 *EXPORT(sound)(void) { return sound; }
i16 *EXPORT(voiceSound)(i32 voice) { return voiceSound[voice & 7]; }
void *EXPORT(logged)(void) { return logged; }
u8 *EXPORT(watched)(void) { return watched; }

static void flagPages(void) {
  for (i32 page = 0; page < 256; page++) S.pageFlags[page] = 0;
  if (S.logReads || S.logWrites)
    for (i32 a = 0; a < 0x10000; a++) {
      if (S.logReads && watched[a] & 1) S.pageFlags[a >> 8] |= PAGE_LOG_READ;
      if (S.logWrites && watched[a] & 2) S.pageFlags[a >> 8] |= PAGE_LOG_WRITE;
    }
  if (S.bootOn && S.hasBoot) S.pageFlags[0xff] |= PAGE_BOOT;
  flagEchoPages();
}

/* Starts from what lies in ram() and registers() and these registers of the processor. `hasBoot`: and in boot() */
void EXPORT(start)(u32 pc, u32 a, u32 x, u32 y, u32 sp, u32 psw, u32 hasBoot) {
  makeRates();
  u8 reg[128], boot[64];
  __builtin_memcpy(reg, S.reg, 128);
  __builtin_memcpy(boot, S.boot, 64);
  __builtin_memset(&S, 0, STATE_SIZE);
  __builtin_memcpy(S.reg, reg, 128);
  S.hasBoot = hasBoot != 0;
  if (hasBoot) __builtin_memcpy(S.boot, boot, 64);
  S.pc = (u16)pc, S.a = (u8)a, S.x = (u8)x, S.y = (u8)y, S.sp = (u8)sp, S.psw = (u8)psw;

  S.test = 0x0a;
  S.control = ram[0xf1];
  S.bootOn = S.control >> 7;
  S.dspAddr = ram[0xf2];
  for (i32 i = 0; i < 4; i++) S.portIn[i] = ram[0xf4 + i];
  for (i32 i = 0; i < 3; i++) {
    S.timer[i].on = S.control >> i & 1;
    S.timer[i].target = ram[0xfa + i];
    S.timer[i].out = ram[0xfd + i] & 15;
    S.timer[i].last = 0u - 1; /* the clock ticks in cycle 0, too */
  }

  S.everyOther = 1; /* the first look at KON and KOFF is in the second sample: "62 and 126" cycles after the timers tick */
  S.noise = 0x4000;
  for (i32 i = 0; i < 8; i++) S.voice[i].offset = 1;
  S.esa = S.reg[ESA];
  S.dir = S.reg[DIR];
  S.noEchoWrite = S.reg[FLG] & FLG_NO_ECHO_WRITES;
  S.endxNext = S.reg[ENDX];
  S.konWritten = S.reg[KON]; /* as if it had been written just now */
  journalClear();
  logCount = soundCount = 0;
  flagPages();
}

/* At most SAMPLES * 32 cycles. The number of samples that were finished. With `wanted` 0 there is nothing to be read in
   sound(); the chip does the same all the same, only faster */
u32 EXPORT(run)(u32 cycles, u32 wanted) {
  u32 end = S.now + cycles;
  soundCount = 0;
  quiet = !wanted && !S.keepVoices;
  silentUntil = end;
  runCpu(end);
  if (S.dspNow != end) dspRun(end);
  S.time += cycles;
  return soundCount;
}

double EXPORT(time)(void) { return (double)S.time; }
u32 EXPORT(now)(void) { return S.now; }
u32 EXPORT(stopped)(void) { return S.special & STOPPED; }

u32 EXPORT(readPort)(u32 port) { return S.portOut[port & 3]; }
void EXPORT(writePort)(u32 port, u32 value) {
  S.portIn[port & 3] = (u8)value;
  if (S.logPorts) logEntry(S.now, LOG_PORT_IN, port & 3, value, 0);
}

/* Between two runs the DSP has done exactly the steps before `now`, so there is nothing to catch up */
void EXPORT(writeDsp)(u32 r, u32 value) {
  if (S.logDsp) logEntry(S.now, LOG_DSP_WRITE, r & 0x7f, value, 0);
  setDspRegister((u8)(r & 0x7f), (u8)value, 0);
}

/* pc, a, x, y, sp, psw: of the instruction that comes next or that was begun */
u32 EXPORT(cpuRegister)(u32 which) {
  switch (which) {
    case 0: return S.pc;
    case 1: return S.a;
    case 2: return S.x;
    case 3: return S.y;
    case 4: return S.sp;
    default: return S.psw;
  }
}
void EXPORT(setCpu)(u32 pc, u32 a, u32 x, u32 y, u32 sp, u32 psw) {
  S.pc = (u16)pc, S.a = (u8)a, S.x = (u8)x, S.y = (u8)y, S.sp = (u8)sp, S.psw = (u8)psw;
  S.partDone = S.waited = 0;
  S.special &= ~STOPPED;
}

i32 EXPORT(voicePhase)(u32 n) { return S.voice[n & 7].phase; }
i32 EXPORT(voiceEnvelope)(u32 n) { return S.voice[n & 7].env; }
i32 EXPORT(voiceBlock)(u32 n) { return S.voice[n & 7].addr; }
i32 EXPORT(voiceOutput)(u32 n) { return S.voice[n & 7].out; }

/* After the caller has put a saved state back */
void EXPORT(restored)(void) {
  makeRates(); /* start() may never have been called */
  journalClear();
  flagPages();
}

void EXPORT(setMuted)(u32 voices) { S.muted = (u8)voices; }
void EXPORT(setEchoOnly)(u32 on) { S.echoOnly = on != 0; }
void EXPORT(setHoldEcho)(u32 on) {
  S.holdEcho = on != 0;
  flagEchoPages();
}
void EXPORT(setKeepVoices)(u32 on) { S.keepVoices = on != 0; }
/* What is logged; for reads and writes the caller fills watched() first */
void EXPORT(setLog)(u32 dsp, u32 keys, u32 reads, u32 writes, u32 ports) {
  S.logDsp = dsp != 0, S.logKeys = keys != 0, S.logReads = reads != 0, S.logWrites = writes != 0;
  S.logPorts = ports != 0;
  flagPages();
}
/* For a test: works everything out step by step, never whole samples at once */
void EXPORT(setStepsOnly)(u32 on) { stepsOnly = on != 0; }
u32 EXPORT(takeLog)(void) {
  u32 count = logCount;
  logCount = 0;
  return count;
}
