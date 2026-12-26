/* The S-DSP: 8 voices, noise, envelopes, echo. It repeats 32 steps for each sample; what a step does and when is
   [Anomie] "SOUND GENERATION", the list with the voices' steps S1-S9 and the cycles 0-31. */

/* ---- reading and writing the common memory

   The DSP is worked out late, in one go (see smp.c). Meanwhile the program may have changed a byte that the DSP reads
   in an earlier cycle. Those changes are in a journal with what was there before. Only writes to the first two pages
   go there; before all others the DSP is brought up to date. */
#define JOURNAL 1024
#define JOURNAL_PAGES 0x200
static struct { u32 time; u16 next; u8 old; } journal[JOURNAL + 1]; /* entry 0 isn't used: 0 ends a list */
static u32 journaled;
/* The entries for one address, oldest first. They count only when `round` is the present one, so that emptying the
   journal is one addition */
static struct { u32 round; u16 first, last; } changes[JOURNAL_PAGES];
static u32 journalRound = 1;

/* The program is about to change a byte in cycle t */
static void journalWrite(u16 a, u32 t) {
  u32 k = ++journaled;
  journal[k].time = t;
  journal[k].old = ram[a];
  journal[k].next = 0;
  if (changes[a].round == journalRound) journal[changes[a].last].next = (u16)k;
  else changes[a].first = (u16)k, changes[a].round = journalRound;
  changes[a].last = (u16)k;
}
static void journalClear(void) {
  journaled = 0;
  journalRound++;
}
/* What the DSP reads in cycle t: what was there before the first change in this cycle or later */
INLINE u8 dspRead(u16 a, u32 t) {
  if (UNLIKELY(a < JOURNAL_PAGES) && changes[a].round == journalRound)
    for (u32 k = changes[a].first; k; k = journal[k].next)
      if ((i32)(journal[k].time - t) >= 0) return journal[k].old;
  return ram[a];
}
INLINE i32 dspReadWord(u16 a, u32 t) { return dspRead(a, t) | dspRead((u16)(a + 1), t) << 8; }

/* ---- the global counter, [Anomie] "COUNTERS"

   It counts from 0x77ff down to 0 and round again. Something with rate R happens when (counter + offset) can be
   divided by the rate's period. That is worked out once for all 30,720 places: a bit for each rate. */
#define ROUND 0x7800
static u32 due[ROUND];

static void makeRates(void) {
  if (due[0]) return;
  static const u16 period[32] = {
    0,   2048, 1536, 1280, 1024, 768, 640, 512, 384, 320, 256, 192, 160, 128, 96, 80,
    64,  48,   40,   32,   24,   20,  16,  12,  10,  8,   6,   5,   4,   3,   2,  1,
  };
  static const u16 offset[3] = { 536, 0, 1040 }; /* rates 3, 6, 9...; 1, 4, 7...; 2, 5, 8... */
  for (i32 rate = 1; rate < 32; rate++) {
    i32 every = period[rate], from = rate >= 30 ? 0 : offset[rate % 3];
    /* the smallest counter with (counter + from) % every == 0 */
    for (i32 at = (every - from % every) % every; at < ROUND; at += every) due[at] |= 1u << rate;
  }
}
INLINE i32 isDue(i32 rate) { return due[S.counter] >> rate & 1; }

/* ---- log */
#define LOG_SIZE 24576
static struct { u32 time; u16 pc, address; u8 value, kind; u16 unused; } logged[LOG_SIZE];
static u32 logCount;

NOINLINE void logEntry(u32 time, u32 kind, u32 address, u32 value, u32 pc) {
  if (logCount == LOG_SIZE) return; /* can't happen: the caller runs in pieces that fit, see api.c */
  logged[logCount].time = time;
  logged[logCount].kind = (u8)kind;
  logged[logCount].address = (u16)address;
  logged[logCount].value = (u8)value;
  logged[logCount++].pc = (u16)pc;
}

/* ---- sound that is handed out */
#define SAMPLES 512 /* the most in one call of run() */
static i16 sound[SAMPLES * 2];
static i16 voiceSound[8][SAMPLES * 2];
static u32 soundCount;

/* ---- a voice */

/* [Anomie] "BRR DECODING". Decodes the next 4 of a block's 16 samples into the group of the ring that isn't needed any
   more. The two bytes were read in S3b and S4. */
static void decode(Voice *v, i32 second) {
  i16 *to = v->ring + v->pos;
  i32 p1 = to[11], p2 = to[10]; /* the two samples before; after a key-on these are the ring's physical end */
  i32 bits = v->data << 8 | second, shift = v->header >> 4, filter = v->header >> 2 & 3;
  for (i32 i = 0; i < 4; i++) {
    i32 s = (i16)(bits << (i * 4)) >> 12;
    s = shift <= 12 ? s * (1 << shift) >> 1 : s < 0 ? -0x800 : 0;
    switch (filter) {
      case 0: break;
      case 1: s += p1 + (-p1 >> 4); break;
      case 2: s += p1 * 2 + (-p1 * 3 >> 5) - p2 + (p2 >> 4); break;
      default: s += p1 * 2 + (-p1 * 13 >> 6) - p2 + (p2 * 3 >> 4); break;
    }
    s = (i16)(clamp16(s) * 2) >> 1; /* clamped to 16 bits, then cut to 15 */
    p2 = p1, p1 = s;
    to[i] = to[i + 12] = (i16)s;
  }
  v->pos = v->pos == 8 ? 0 : v->pos + 4;
}

/* The four samples around the place, weighted: [fullsnes] "4-Point Gaussian Interpolation". The sums have 16 bits, so
   the products are cut there ([Anomie] cuts them at 15 bits; [test] "rounding of the interpolation" says 16). The first
   three wrap, the last one is clamped. Gives 16 bits, of which the lowest is always 0. */
INLINE i32 interpolate(const Voice *v) {
  i32 d = v->index >> 4 & 0xff;
  const i16 *s = v->ring + v->pos + (v->index >> 12), *up = GAUSS + d, *down = GAUSS + 0xff - d;
  i32 out = (down[0] * s[0] >> 10) + (down[0x100] * s[1] >> 10) + (up[0x100] * s[2] >> 10);
  return clamp16(wrap16(out) + (up[0] * s[3] >> 10)) & ~1;
}

/* [Anomie] VxADSR1, VxADSR2 and VxGAIN: "These registers are actually used to update the envelope every sample".
   `second` is ADSR2 or GAIN, loaded in this step. */
INLINE void envelope(Voice *v, i32 second) {
  i32 env = v->env, next, rate;
  if (v->phase == RELEASE) {
    if (env == 0) return;
    env -= 8;
    v->env = env < 0 ? 0 : env;
    return;
  }
  if (v->adsr1 & 0x80) {
    if (v->phase == ATTACK) {
      rate = (v->adsr1 & 15) * 2 + 1;
      next = env + (rate == 31 ? 1024 : 32);
    } else {
      rate = v->phase == DECAY ? (v->adsr1 >> 4 & 7) * 2 + 16 : second & 31;
      next = env - ((env - 1 >> 8) + 1);
    }
  } else if (second & 0x80) {
    rate = second & 31;
    switch (second >> 5 & 3) {
      case 0: next = env - 32; break;
      case 1: next = env - ((env - 1 >> 8) + 1); break;
      case 2: next = env + 32; break;
      default: next = env + ((u32)v->hiddenEnv < 0x600 ? 32 : 8); break;
    }
  } else {
    rate = 31;
    next = (second & 0x7f) << 4;
  }
  /* the changes of phase look at the calculated value, whether or not it is time to take it */
  if (v->phase == DECAY && next >> 8 == second >> 5) v->phase = SUSTAIN;
  v->hiddenEnv = next;
  if ((u32)next > 0x7ff) {
    next = next < 0 ? 0 : 0x7ff;
    if (v->phase == ATTACK) v->phase = DECAY;
  }
  if (isDue(rate)) v->env = next;
}

#define REG(n, r) S.reg[(n) << 4 | (r)]

INLINE void s1(i32 n) { S.voice[n].srcn = REG(n, SRCN); }

INLINE void s2(i32 n, u32 t) {
  Voice *v = &S.voice[n];
  i32 entry = (S.dir << 8) + v->srcn * 4;
  if (UNLIKELY(v->starting == 5)) {
    v->addr = (u16)dspReadWord((u16)entry, t);
    v->offset = 1;
    v->keyed = v->srcn;
    if (S.logKeys) logEntry(t, LOG_KEY_ON, n, v->srcn, S.konPc[n]);
  } else if (v->offset == 7) {
    /* The last group of a block may be next, and then S4 needs the address of the loop. [Anomie] leaves open whether S2
       reads it only after the end of the block; [test] "the address of the loop is the one that S2 read before the end of the block" */
    v->loop = (u16)dspReadWord((u16)(entry + 2), t);
  }
  v->pitch = REG(n, PITCHL);
  v->adsr1 = REG(n, ADSR1);
}

INLINE void s3a(i32 n) {
  Voice *v = &S.voice[n];
  v->pitch |= (REG(n, PITCHH) & 0x3f) << 8;
  /* [Anomie] leaves voices with noise out; [test] "modulation works on a voice with noise, too" */
  if (n > 0 && S.pmon >> n & 1) v->pitch += (S.voice[n - 1].out >> 5) * v->pitch >> 10;
}

INLINE void s3b(i32 n, u32 t) {
  Voice *v = &S.voice[n];
  v->header = dspRead(v->addr, t);
  v->data = dspRead((u16)(v->addr + v->offset), t);
}

/* The noise's 15 bits as a sample of 16 */
INLINE i32 noiseSample(void) { return (i16)(S.noise * 2); }

INLINE void s3c(i32 n, u32 t) {
  Voice *v = &S.voice[n];
  v->shown = (u8)(v->env >> 4); /* [test] "ENVX shows the envelope that the sample was multiplied with ..." */
  if (v->env == 0) v->out = 0;
  else v->out = ((S.non >> n & 1 ? noiseSample() : interpolate(v)) * v->env >> 11) & ~1;

  i32 over = (v->header & (BRR_END | BRR_LOOP)) == BRR_END && v->starting < 5; /* the last block, and no loop */
  if (S.reg[FLG] & FLG_RESET || over) {
    /* A voice in its release has had its end in the log already */
    if (S.logKeys && over && v->phase != RELEASE) logEntry(t, LOG_END, n, v->keyed, 0);
    v->phase = RELEASE;
    v->env = 0;
  }
  /* Decided before a key-on is taken: the last group for what the voice did until now is still decoded, also when that
     was the start of another key-on ([Anomie] "The final pre-KON BRR decode also occurs here") */
  v->decodes = v->starting ? v->starting >= 2 && v->starting <= 4 : v->index >= 0x4000;
  if (S.everyOther) { /* step 30 has just loaded KON and KOFF */
    if (S.koff >> n & 1) {
      if (S.logKeys && v->phase != RELEASE) logEntry(t, LOG_KEY_OFF, n, v->keyed, S.koffPc[n]);
      v->phase = RELEASE;
    }
    if (S.kon >> n & 1) {
      v->starting = 6;
      v->phase = ATTACK;
      v->env = v->hiddenEnv = 0; /* [test] "bent increase after a key-on ..." */
    }
  }
  i32 second = v->adsr1 & 0x80 ? REG(n, ADSR2) : REG(n, GAIN);
  if (v->starting <= 1) envelope(v, second);
}

/* A run without sound needn't make the sums of the voices, nor the volumes: nobody will ever see them. Only those for
   its last samples are made, so that the chip is in the same state afterwards as after a run with sound. `silent` says
   that this is the case for the sample that the voices are being summed up for, `silentUntil` when it ends. */
static u8 quiet, silent;
static u32 silentUntil;

/* The voice's sound joins the sums of one side: 0 left, 1 right */
INLINE void mixVoice(i32 n, i32 side) {
  if (silent && !(S.eon >> n & 1)) return;
  i32 amp = S.voice[n].out * (int8_t)REG(n, VOLL + side) >> 7;
  S.voiceNow[n][side] = amp; /* also when nobody wants it: that is faster than asking */
  if (amp == 0 || S.muted >> n & 1) return;
  S.mainOut[side] = clamp16(S.mainOut[side] + amp);
  if (S.eon >> n & 1) S.echoOut[side] = clamp16(S.echoOut[side] + amp);
}

INLINE void s4(i32 n, u32 t) {
  Voice *v = &S.voice[n];
  mixVoice(n, 0);
  v->ended = 0;
  if (v->decodes) {
    decode(v, dspRead((u16)(v->addr + v->offset + 1), t));
    v->offset += 2;
    if (v->offset == 9) {
      v->offset = 1;
      if (v->header & BRR_END) {
        v->addr = v->loop;
        v->ended = 1;
      } else {
        v->addr += 9;
      }
    }
  }
  if (UNLIKELY(v->starting)) {
    /* [Anomie] "When a voice is keyed on": 6 is the sample with the key-on, 5 reads the start address, 4-2 decode one
       group each, 1 begins with the envelope, and the next one is the first to be heard */
    if (v->starting == 6) v->index = 0, v->pos = 0;
    v->starting--;
  } else {
    v->index = (v->index & 0x3fff) + v->pitch;
    if (v->index > 0x7fff) v->index = 0x7fff;
  }
}

INLINE void s5(i32 n) {
  Voice *v = &S.voice[n];
  mixVoice(n, 1);
  S.endxNext = S.reg[ENDX] | v->ended << n;
  if (v->starting == 5) S.endxNext &= ~(1 << n); /* keyed on in this sample */
}
INLINE void s6(i32 n) { S.outxNext = (u8)(S.voice[n].out >> 8); }
INLINE void s7(i32 n) {
  S.reg[ENDX] = S.endxNext;
  S.envxNext = S.voice[n].shown;
}
INLINE void s8(i32 n) { REG(n, OUTX) = S.outxNext; }
INLINE void s9(i32 n) { REG(n, ENVX) = S.envxNext; }

/* ---- echo, [Anomie] steps 22-30, "VOLUME CONTROL & ECHO" and FFCx */

INLINE void echoRead(i32 side, u32 t) {
  i32 s = (i16)dspReadWord((u16)(S.echoPtr + side * 2), t) >> 1;
  S.echoHistory[side][S.echoAt] = S.echoHistory[side][S.echoAt + 8] = (i16)s;
}
/* Coefficient k, for both sides: FFC0 is for the oldest of the 8 samples */
INLINE void echoFilter(i32 k) {
  i32 factor = (int8_t)S.reg[k << 4 | FIR];
  for (i32 side = 0; side < 2; side++) {
    i32 product = S.echoHistory[side][S.echoAt + 1 + k] * factor >> 6;
    if (k < 7) S.echoIn[side] = wrap16(S.echoIn[side] + product);
    else S.echoIn[side] = clamp16(S.echoIn[side] + wrap16(product)) & ~1;
  }
}
INLINE void output(i32 side) {
  if (silent) {
    S.mainOut[side] = 0;
    return;
  }
  i32 out = S.echoOnly ? 0 : wrap16(S.mainOut[side] * (int8_t)S.reg[MVOLL + (side << 4)] >> 7);
  out = clamp16(out + wrap16(S.echoIn[side] * (int8_t)S.reg[EVOLL + (side << 4)] >> 7));
  S.mainOut[side] = 0;
  S.finished[side] = (i16)out;
}
INLINE void echoWrite(i32 side) {
  if (!S.noEchoWrite && S.test & 2 && !S.holdEcho) {
    ram[(u16)(S.echoPtr + side * 2)] = (u8)S.echoOut[side];
    ram[(u16)(S.echoPtr + side * 2 + 1)] = (u8)(S.echoOut[side] >> 8);
  }
  S.echoOut[side] = 0;
}

INLINE void step22(u32 t) {
  S.echoAt = S.echoAt + 1 & 7;
  S.echoPtr = (u16)((S.esa << 8) + S.echoOffset);
  echoRead(0, t);
  S.echoIn[0] = S.echoIn[1] = 0;
  echoFilter(0);
}
INLINE void step23(u32 t) {
  echoRead(1, t);
  echoFilter(1);
  echoFilter(2);
}
INLINE void step24(void) {
  echoFilter(3);
  echoFilter(4);
  echoFilter(5);
}
INLINE void step25(void) {
  echoFilter(6);
  echoFilter(7);
}
INLINE void step26(void) {
  output(0);
  i32 feedback = (int8_t)S.reg[EFB];
  for (i32 side = 0; side < 2; side++)
    S.echoOut[side] = clamp16(S.echoOut[side] + wrap16(S.echoIn[side] * feedback >> 7)) & ~1;
}
INLINE void step27(void) {
  output(1);
  if (S.reg[FLG] & FLG_MUTE) S.finished[0] = S.finished[1] = 0; /* [test] "the mute is looked at ..." */
  S.pmon = S.reg[PMON];
  if (soundCount < SAMPLES) {
    sound[soundCount * 2] = S.finished[0];
    sound[soundCount * 2 + 1] = S.finished[1];
    if (S.keepVoices)
      for (i32 n = 0; n < 8; n++) {
        voiceSound[n][soundCount * 2] = (i16)clamp16(S.voiceNow[n][0]);
        voiceSound[n][soundCount * 2 + 1] = (i16)clamp16(S.voiceNow[n][1]);
      }
    soundCount++;
  }
}
INLINE void step28(void) {
  S.non = S.reg[NON];
  S.eon = S.reg[EON];
  S.dir = S.reg[DIR];
  S.noEchoWrite = S.reg[FLG] & FLG_NO_ECHO_WRITES;
}
static void flagEchoPages(void);
INLINE void step29(void) {
  S.counter = S.counter == 0 ? ROUND - 1 : S.counter - 1;
  echoWrite(0);
  if (S.echoOffset == 0) S.echoLength = (S.reg[EDL] & 15) << 11;
  S.esa = S.reg[ESA];
  S.noEchoWrite = S.reg[FLG] & FLG_NO_ECHO_WRITES;
  S.everyOther ^= 1;
  if (S.everyOther) S.konWritten &= ~S.kon; /* 63 cycles after they were taken */
}
INLINE void step30(void) {
  echoWrite(1);
  S.echoOffset += 4;
  if (S.echoOffset >= S.echoLength) {
    S.echoOffset = 0;
    flagEchoPages();
  }
  if (isDue(S.reg[FLG] & 31)) S.noise = (S.noise >> 1 & 0x3fff) | ((S.noise ^ S.noise >> 1) & 1) << 14;
  if (S.everyOther) {
    S.kon = S.konWritten;
    S.koff = S.reg[KOFF];
  }
}

/* ---- all together

   Step by step, or a whole sample at once. The second is 10 to 30 % faster and gives the same: it begins with
   step 26, and from there to the next step 25 the voices can be done one after the other. Nothing changes the
   registers meanwhile (a write of the program would have brought the DSP up to date first), each voice needs only the
   sound of the one before it, S5 to S9 of every voice lie within the 32 steps, and the echo has written its sample
   (29, 30) before any voice reads memory. `stepsOnly` is for the test that compares the two. */
static u8 stepsOnly;

static void wholeSample(u32 t) {
  /* the next sample, which this one's voices are for, leaves the chip in t + 32 and t + 33. It is overwritten when the
     one after it still comes in the same run */
  silent = quiet && (i32)(silentUntil - t) > 65;
  step26();
  step27();
  step28();
  step29();
  step30();
  s3c(0, t + 4);
  s4(0, t + 5);
  s5(0), s6(0), s7(0), s8(0), s9(0);
  /* unrolled, each voice's registers have fixed addresses: a tenth faster */
#pragma clang loop unroll(full)
  for (i32 n = 1; n < 8; n++) {
    u32 at = t + 3 + n * 3; /* V1:S2 is in step 0, 6 after the 26 */
    if (n > 1) s1(n);
    s2(n, at);
    s3a(n), s3b(n, at + 1), s3c(n, at + 1);
    s4(n, at + 2);
    s5(n), s6(n), s7(n), s8(n), s9(n);
  }
  s1(0), s1(1);
  s2(0, t + 27);
  s3a(0);
  step22(t + 28);
  step23(t + 29);
  step24();
  s3b(0, t + 31);
  step25();
}

/* Does all steps before cycle `until` */
static void dspRun(u32 until) {
  u32 t = S.dspNow;
  S.dspNow = until;
#define NEXT(k) \
  if (++t == until) { S.step = (k) & 31; break; }
  switch (S.step) {
    for (;;) {
      case 0: s5(0); s2(1, t); NEXT(1)
      case 1: s6(0); s3a(1); s3b(1, t); s3c(1, t); NEXT(2)
      case 2: s7(0); s4(1, t); s1(3); NEXT(3)
      case 3: s8(0); s5(1); s2(2, t); NEXT(4)
      case 4: s9(0); s6(1); s3a(2); s3b(2, t); s3c(2, t); NEXT(5)
      case 5: s7(1); s4(2, t); s1(4); NEXT(6)
      case 6: s8(1); s5(2); s2(3, t); NEXT(7)
      case 7: s9(1); s6(2); s3a(3); s3b(3, t); s3c(3, t); NEXT(8)
      case 8: s7(2); s4(3, t); s1(5); NEXT(9)
      case 9: s8(2); s5(3); s2(4, t); NEXT(10)
      case 10: s9(2); s6(3); s3a(4); s3b(4, t); s3c(4, t); NEXT(11)
      case 11: s7(3); s4(4, t); s1(6); NEXT(12)
      case 12: s8(3); s5(4); s2(5, t); NEXT(13)
      case 13: s9(3); s6(4); s3a(5); s3b(5, t); s3c(5, t); NEXT(14)
      case 14: s7(4); s4(5, t); s1(7); NEXT(15)
      case 15: s8(4); s5(5); s2(6, t); NEXT(16)
      case 16: s9(4); s6(5); s3a(6); s3b(6, t); s3c(6, t); NEXT(17)
      case 17: s1(0); s7(5); s4(6, t); NEXT(18)
      case 18: s8(5); s5(6); s2(7, t); NEXT(19)
      case 19: s9(5); s6(6); s3a(7); s3b(7, t); s3c(7, t); NEXT(20)
      case 20: s1(1); s7(6); s4(7, t); NEXT(21)
      case 21: s2(0, t); s8(6); s5(7); NEXT(22)
      case 22: s3a(0); s9(6); s6(7); step22(t); NEXT(23)
      case 23: s7(7); step23(t); NEXT(24)
      case 24: s8(7); step24(); NEXT(25)
      case 25: s3b(0, t); s9(7); step25(); NEXT(26)
      case 26:
        if (!stepsOnly && until - t >= 32) {
          do wholeSample(t), t += 32;
          while (until - t >= 32);
          silent = 0;
          if (t == until) { S.step = 26; break; }
        }
        step26();
        NEXT(27)
      case 27: step27(); NEXT(28)
      case 28: step28(); NEXT(29)
      case 29: step29(); NEXT(30)
      case 30: step30(); s3c(0, t); NEXT(31)
      case 31: s4(0, t); s1(2); NEXT(32)
    }
  }
#undef NEXT
  if (journaled) journalClear();
}
