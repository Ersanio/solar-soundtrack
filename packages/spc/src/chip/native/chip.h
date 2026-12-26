/* The sound chip of the SNES: SPC700 processor, timers, ports, 64 KB of RAM and the S-DSP.

   Written from descriptions of the hardware, not from another emulator. The comments name the
   description that a part follows:

     [Anomie]    "Anomie's S-DSP Doc", with additions by jwdonal, revision 1212 (2015-09-28)
     [fullsnes]  "Nocash SNES hardware specifications", chapters "SNES APU ..."
     [Bleakley]  Kris Bleakley, "SPC700 Commands", table 1-1 "Instruction Operation" (2014): what a logic analyzer
                 shows on the processor's bus in each cycle of each instruction
     [thread]    measurements on a console by blargg, quoted by jwdonal in the forum thread "SPC700 timers"
     [test]      no description says it, or two contradict each other: found by an experiment, which the comment
                 names

   One cycle is one of the processor's, 1,024,000 a second. The S-DSP does one of its 32 steps in each, and then the
   processor has its one access to memory ([fullsnes] "Register and RAM Access Timing Chart": two accesses of the DSP,
   then one of the CPU). So everything here is a matter of what happens in which cycle.

   There is one chip in one instance of the program, and all that it is lies in the one struct `S`. A saved state is
   a copy of its first part. */
#include <stdint.h>

typedef uint8_t u8;
typedef int16_t i16;
typedef uint16_t u16;
typedef int32_t i32;
typedef uint32_t u32;
typedef uint64_t u64;

/* A function the page can call. In C it has another name, so that it can be called like what it is about */
#define EXPORT(name) __attribute__((export_name(#name))) api_##name
#define INLINE static inline __attribute__((always_inline))
#define NOINLINE static __attribute__((noinline))
#define LIKELY(x) __builtin_expect(!!(x), 1)
#define UNLIKELY(x) __builtin_expect(!!(x), 0)

/* Registers of the DSP. Those of a voice are at (voice << 4) + the number. */
enum {
  VOLL = 0x00, VOLR = 0x01, PITCHL = 0x02, PITCHH = 0x03, SRCN = 0x04, ADSR1 = 0x05, ADSR2 = 0x06, GAIN = 0x07,
  ENVX = 0x08, OUTX = 0x09,
  MVOLL = 0x0c, MVOLR = 0x1c, EVOLL = 0x2c, EVOLR = 0x3c, KON = 0x4c, KOFF = 0x5c, FLG = 0x6c, ENDX = 0x7c,
  EFB = 0x0d, PMON = 0x2d, NON = 0x3d, EON = 0x4d, DIR = 0x5d, ESA = 0x6d, EDL = 0x7d, FIR = 0x0f
};
enum { FLG_RESET = 0x80, FLG_MUTE = 0x40, FLG_NO_ECHO_WRITES = 0x20 };
enum { RELEASE, ATTACK, DECAY, SUSTAIN };
enum { BRR_END = 1, BRR_LOOP = 2 };
enum {
  STOPPED = 1,        /* STOP and SLEEP: nothing on the SNES wakes the processor up again */
  SLOW = 2            /* $F0 asks for waits */
};

/* What is written into the log (chip.ts has the same numbers). */
enum { LOG_DSP_WRITE = 1, LOG_KEY_ON, LOG_KEY_OFF, LOG_READ, LOG_WRITE, LOG_PORT_IN, LOG_END };

typedef struct {
  i16 ring[24];      /* 12 decoded samples of 15 bits; kept twice, so reading 4 in a row never wraps */
  i32 pos;           /* where the oldest of the three groups in the ring begins: 0, 4 or 8 */
  i32 index;         /* place between the samples, in 1/4096, counted from pos; the next group is due at 0x4000 */
  i32 pitch;         /* the step for this sample, modulation included */
  i32 env;           /* 0-0x7ff */
  i32 hiddenEnv;     /* the last value calculated, before it was cut to 0-0x7ff */
  i32 out;           /* the sample with its envelope, 16 bits, the lowest always 0 */
  i32 starting;      /* 6-1 for the samples between a key-on and the first sound, else 0 */
  u16 addr;          /* of the BRR block that is being read */
  u16 loop;          /* where it goes on when this block is the last one */
  u8 offset;         /* in the block: 1, 3, 5 or 7 */
  u8 header, data;   /* loaded in S3b */
  u8 srcn, adsr1;    /* loaded in S1 and S2 */
  u8 phase;
  u8 shown;          /* the envelope as ENVX will show it */
  u8 decodes;        /* S4 has to decode a group in this sample */
  u8 ended;          /* the last block is complete: ENDX gets its bit in this sample */
  u8 keyed;          /* number of the sample it was keyed on with, for the log */
} Voice;

typedef struct {
  u64 time;           /* cycles since load(), up to `now` */
  u32 now;            /* the same as 32 bits, which may wrap. The processor's next access is in this cycle */

  /* ---- processor */
  u16 pc;
  u8 a, x, y, sp, psw;
  u8 special;         /* why whole instructions can't just run one after the other: STOPPED, SLOW */
  u16 opPc;           /* where the current instruction begins */
  /* An instruction that run() had to leave in the middle: the bytes it has read so far. See cpu.c */
  u8 partDone, partAt;
  u8 waited;          /* cycles that its next access has waited already, when $F0 slows it down */
  u8 part[16];

  /* ---- timers and ports */
  u8 control, dspAddr, test;
  u8 portIn[4], portOut[4];
  struct { u8 on, target, count, out; u32 last; } timer[3];
  u8 clockPhase;      /* cycles since the timers' common clock ticked, at time 0 */
  u8 bootOn;          /* bit 7 of $F1: the program sees the boot program at $FFC0. The DSP always sees the RAM ([test]) */
  u8 hasBoot;
  u8 boot[64];

  /* ---- S-DSP */
  u32 dspNow;         /* the cycle of its next step; behind `now` while nobody can tell the difference */
  i32 step;           /* 0-31, numbered as [Anomie] does */
  u8 everyOther;      /* key-ons and key-offs are looked at in every second sample */
  u8 reg[128];
  Voice voice[8];
  i32 counter;        /* the global counter for envelopes and noise */
  i32 noise;
  u8 konWritten;      /* "internal KON": what was written and not yet taken */
  u8 kon, koff;       /* loaded in step 30 */
  u8 pmon, non, eon, dir, esa, noEchoWrite; /* loaded in steps 27-29 */
  u8 endxNext, envxNext, outxNext;          /* on their way into the registers, see S5-S9 */
  i32 mainOut[2], echoOut[2];               /* the sums of the voices */
  i16 finished[2];                          /* the sample as it leaves the chip: left in step 26, right in 27 */
  i32 echoIn[2];                            /* the filter's sums, then its results */
  i16 echoHistory[2][16];                   /* the last 8 samples from the echo buffer, kept twice */
  i32 echoAt;                               /* the newest one in echoHistory */
  i32 echoOffset, echoLength;               /* bytes */
  u16 echoPtr;
  i32 voiceNow[8][2];                       /* each voice's own sound of the sample that is being made */
  u16 konPc[8], koffPc[8];                  /* which instruction wrote the bit, for the log */

  /* ---- not part of a saved state from here on: what the caller has set, and helpers that are rebuilt */
  u8 pageFlags[256];  /* see smp.c */
  u8 muted;           /* voices that aren't heard */
  u8 echoOnly;        /* the voices' own sum isn't heard, only the echo */
  u8 holdEcho;        /* the echo isn't written into the RAM */
  u8 keepVoices;
  u8 logDsp, logKeys, logReads, logWrites, logPorts;
} Chip;

static Chip S;
static u8 ram[0x10000];

INLINE i32 clamp16(i32 v) { return v < -32768 ? -32768 : v > 32767 ? 32767 : v; }
INLINE i32 wrap16(i32 v) { return (i16)v; }
