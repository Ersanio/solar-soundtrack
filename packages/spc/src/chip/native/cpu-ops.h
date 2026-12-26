/* All 256 instructions of the SPC700, cycle by cycle. cpu.c includes this file twice, with two meanings of the words
   for an access to the bus: READ(address), WRITE(address, value), FETCH() (the next byte of the program), DUMMY(address)
   (a read whose value isn't used, but which happens: it sets a timer's output to 0; it isn't logged), PEEK() (such a
   read of the byte behind an instruction that has only one byte: "[PC+1]" in the table) and IDLE() (a cycle whose access
   has no effect: "IO"). Each of them is one cycle, and their order is [Bleakley] table 1-1; the number of its row stands
   at each group. What the instructions calculate is [fullsnes] "SNES APU SPC700 CPU ...".

   MAY_BE_SLOW_NOW(second, third) stands behind each write after which an instruction goes on, if that write can go to
   $F0; see cpu.c. It gets what the second and the third access have read. */

/* Flags. N is bit 7 of `n`, Z is set when `z` is 0, C is bit 0 of `c`. The others stay in `psw`. */
#define NZ(value) (n = z = (value))
#define GET_PSW() ((psw & 0x7c) | (n & 0x80) | (z == 0) << 1 | (c & 1))
#define SET_PSW(value) do { u8 p_ = (value); psw = p_; n = p_; z = ~p_ & 2; c = p_ & 1; } while (0)

#define DP(address) ((u16)((psw << 3 & 0x100) | (u8)(address)))
#define STACK(address) ((u16)(0x100 | (u8)(address)))
#define PUSH(value) (WRITE(STACK(sp), value), sp--)
#define POP() (sp++, READ(STACK(sp)))
#define JUMP(offset) do { IDLE(); IDLE(); pc += (int8_t)(offset); } while (0)
#define BRANCH(condition) { u8 to = FETCH(); if (condition) JUMP(to); break; }
/* `at` becomes the address that follows in the program, or the one that lies at `d` in the direct page */
#define ABSOLUTE u16 at = FETCH(); at |= FETCH() << 8
#define POINTER(d) u16 at = READ(DP(d)); at |= READ(DP((d) + 1)) << 8

/* one ALU operation on `left` and `right`. The result is in `left`; CMP leaves it alone */
#define OP_OR NZ(left |= right)
#define OP_AND NZ(left &= right)
#define OP_EOR NZ(left ^= right)
#define COMPARE(l, r) do { i32 d_ = (l) - (r); c = d_ >= 0; NZ((u8)d_); } while (0)
#define OP_CMP COMPARE(left, right)
#define OP_ADC \
  do { \
    i32 sum_ = left + right + (c & 1); \
    psw = (psw & ~0x48) | ((left ^ right ^ sum_) >> 1 & 0x08) | (~(left ^ right) & (left ^ sum_) & 0x80) >> 1; \
    c = sum_ >> 8; \
    NZ(left = (u8)sum_); \
  } while (0)
#define OP_SBC do { right ^= 0xff; OP_ADC; } while (0)

/* The 12 ways to name the operands of an ALU operation. WRITES is 0 for CMP, which spends that cycle without writing.
   In order: 16. #i, 14a. (X), 6a. d, 12a. d+X, 1a. !a, 3. !a+X, 4. !a+Y, 9. [d+X], 10. [d]+Y, 7a. d,d (the source comes
   first in the program), 8. d,#i, 15. (X),(Y) */
#define ALU(row, OP, WRITES) \
  case row + 0x08: { u8 right = FETCH(), left = a; OP; a = left; break; } \
  case row + 0x06: { PEEK(); u8 right = READ(DP(x)), left = a; OP; a = left; break; } \
  case row + 0x04: { u8 d = FETCH(), right = READ(DP(d)), left = a; OP; a = left; break; } \
  case row + 0x14: { u8 d = FETCH(); IDLE(); u8 right = READ(DP(d + x)), left = a; OP; a = left; break; } \
  case row + 0x05: { ABSOLUTE; u8 right = READ(at), left = a; OP; a = left; break; } \
  case row + 0x15: { ABSOLUTE; IDLE(); at += x; u8 right = READ(at), left = a; OP; a = left; break; } \
  case row + 0x16: { ABSOLUTE; IDLE(); at += y; u8 right = READ(at), left = a; OP; a = left; break; } \
  case row + 0x07: { u8 d = FETCH() + x; IDLE(); POINTER(d); u8 right = READ(at), left = a; OP; a = left; break; } \
  case row + 0x17: { u8 d = FETCH(); POINTER(d); IDLE(); at += y; u8 right = READ(at), left = a; OP; a = left; break; } \
  case row + 0x09: { \
    u8 s = FETCH(), right = READ(DP(s)), d = FETCH(), left = READ(DP(d)); \
    OP; \
    if (WRITES) WRITE(DP(d), left); else IDLE(); \
    break; } \
  case row + 0x18: { \
    u8 right = FETCH(), d = FETCH(), left = READ(DP(d)); \
    OP; \
    if (WRITES) WRITE(DP(d), left); else IDLE(); \
    break; } \
  case row + 0x19: { \
    PEEK(); \
    u8 right = READ(DP(y)), left = READ(DP(x)); \
    OP; \
    if (WRITES) WRITE(DP(x), left); else IDLE(); \
    break; }

ALU(0x00, OP_OR, 1)
ALU(0x20, OP_AND, 1)
ALU(0x40, OP_EOR, 1)
ALU(0x60, OP_CMP, 0)
ALU(0x80, OP_ADC, 1)
ALU(0xa0, OP_SBC, 1)

/* Read, change, write: shifts, INC, DEC. `v` is the byte. 6b. d, 12b. d+X, 1d. !a, 5. A */
#define DO_ASL c = v >> 7; NZ(v = (u8)(v << 1))
#define DO_ROL i32 in = c & 1; c = v >> 7; NZ(v = (u8)(v << 1 | in))
#define DO_LSR c = v & 1; NZ(v >>= 1)
#define DO_ROR i32 in = c << 7 & 0x80; c = v & 1; NZ(v = (u8)(v >> 1 | in))
#define DO_DEC NZ(--v)
#define DO_INC NZ(++v)
#define CHANGE(row, DO) \
  case row + 0x0b: { u16 at = DP(FETCH()); u8 v = READ(at); DO; WRITE(at, v); break; } \
  case row + 0x1b: { u8 d = FETCH(); IDLE(); u16 at = DP(d + x); u8 v = READ(at); DO; WRITE(at, v); break; } \
  case row + 0x0c: { ABSOLUTE; u8 v = READ(at); DO; WRITE(at, v); break; } \
  case row + 0x1c: { PEEK(); u8 v = a; DO; a = v; break; }

CHANGE(0x00, DO_ASL)
CHANGE(0x20, DO_ROL)
CHANGE(0x40, DO_LSR)
CHANGE(0x60, DO_ROR)
CHANGE(0x80, DO_DEC)
CHANGE(0xa0, DO_INC)

/* SET1, CLR1 (6b), BBS, BBC (11) */
#define BIT(k) \
  case (k << 5) + 0x02: { u16 at = DP(FETCH()); u8 v = READ(at); WRITE(at, v | 1 << k); break; } \
  case (k << 5) + 0x12: { u16 at = DP(FETCH()); u8 v = READ(at); WRITE(at, v & ~(1 << k)); break; } \
  case (k << 5) + 0x03: { u8 d = FETCH(), v = READ(DP(d)); IDLE(); BRANCH(v >> k & 1) } \
  case (k << 5) + 0x13: { u8 d = FETCH(), v = READ(DP(d)); IDLE(); BRANCH(!(v >> k & 1)) }

BIT(0) BIT(1) BIT(2) BIT(3) BIT(4) BIT(5) BIT(6) BIT(7)

/* 20e. TCALL: 16 calls through the table below $FFE0 */
#define TCALL(k) \
  case (k << 4) + 0x01: \
    PEEK(); IDLE(); PUSH(pc >> 8); PUSH(pc); IDLE(); \
    pc = READ(0xffde - 2 * k); \
    pc |= READ(0xffdf - 2 * k) << 8; \
    break;

TCALL(0) TCALL(1) TCALL(2) TCALL(3) TCALL(4) TCALL(5) TCALL(6) TCALL(7)
TCALL(8) TCALL(9) TCALL(10) TCALL(11) TCALL(12) TCALL(13) TCALL(14) TCALL(15)

/* 19a. Branches */
case 0x10: BRANCH(!(n & 0x80))
case 0x30: BRANCH(n & 0x80)
case 0x50: BRANCH(!(psw & 0x40))
case 0x70: BRANCH(psw & 0x40)
case 0x90: BRANCH(!(c & 1))
case 0xb0: BRANCH(c & 1)
case 0xd0: BRANCH(z)
case 0xf0: BRANCH(!z)
case 0x2f: BRANCH(1)

/* Compare or count, then branch: CBNE d (11), CBNE d+X (12c), DBNZ d (11), DBNZ Y (19b) */
case 0x2e: { u8 d = FETCH(), v = READ(DP(d)); IDLE(); BRANCH(v != a) }
case 0xde: { u8 d = FETCH(); IDLE(); u8 v = READ(DP(d + x)); IDLE(); BRANCH(v != a) }
case 0x6e: { u8 d = FETCH(), v = READ(DP(d)); WRITE(DP(d), v - 1); MAY_BE_SLOW_NOW(d, v) BRANCH(v != 1) }
case 0xfe: { PEEK(); IDLE(); y--; BRANCH(y) }

/* 17. Work inside the processor */
case 0x00: PEEK(); break;                               /* NOP */
case 0x20: PEEK(); psw &= ~0x20; break;                 /* CLRP */
case 0x40: PEEK(); psw |= 0x20; break;                  /* SETP */
case 0x60: PEEK(); c = 0; break;                        /* CLRC */
case 0x80: PEEK(); c = 1; break;                        /* SETC */
case 0xe0: PEEK(); psw &= ~0x48; break;                 /* CLRV: H as well */
case 0xed: PEEK(); IDLE(); c ^= 1; break;               /* NOTC */
case 0xa0: PEEK(); IDLE(); psw |= 0x04; break;          /* EI */
case 0xc0: PEEK(); IDLE(); psw &= ~0x04; break;         /* DI */
case 0x9f:                                              /* XCN */
  PEEK(); IDLE(); IDLE(); IDLE();
  NZ(a = (u8)(a >> 4 | a << 4));
  break;
case 0xdf:                                              /* DAA */
  PEEK(); IDLE();
  if (c & 1 || a > 0x99) a += 0x60, c = 1;
  if (psw & 0x08 || (a & 15) > 9) a += 6;
  NZ(a);
  break;
case 0xbe:                                              /* DAS */
  PEEK(); IDLE();
  if (!(c & 1) || a > 0x99) a -= 0x60, c = 0;
  if (!(psw & 0x08) || (a & 15) > 9) a -= 6;
  NZ(a);
  break;
case 0xcf: {                                            /* MUL: N and Z from Y alone */
  PEEK();
  for (i32 i = 0; i < 7; i++) IDLE();
  u16 product = y * a;
  a = (u8)product;
  NZ(y = product >> 8);
  break;
}
case 0x9e: {                                            /* DIV: 9 bits of result, the highest is V */
  PEEK();
  for (i32 i = 0; i < 10; i++) IDLE();
  i32 ya = y << 8 | a;
  psw = (psw & ~0x48) | ((y & 15) >= (x & 15)) << 3 | (y >= x) << 6;
  if (y < x << 1) {
    a = (u8)(ya / x);
    y = (u8)(ya % x);
  } else { /* more than 9 bits: here the chip's way of dividing shows */
    a = (u8)(255 - (ya - (x << 9)) / (256 - x));
    y = (u8)(x + (ya - (x << 9)) % (256 - x));
  }
  NZ(a);
  break;
}
case 0xef: case 0xff:                                   /* SLEEP, STOP: no interrupt will end it. [fullsnes] waits */
  PEEK(); PEEK();
  S.special |= STOPPED;
  pc--;
  break;

/* Registers */
case 0x5d: PEEK(); NZ(x = a); break;
case 0x7d: PEEK(); NZ(a = x); break;
case 0x9d: PEEK(); NZ(x = sp); break;
case 0xbd: PEEK(); sp = x; break;
case 0xdd: PEEK(); NZ(a = y); break;
case 0xfd: PEEK(); NZ(y = a); break;
case 0x1d: PEEK(); NZ(--x); break;
case 0x3d: PEEK(); NZ(++x); break;
case 0xdc: PEEK(); NZ(--y); break;
case 0xfc: PEEK(); NZ(++y); break;

/* Compares of X and Y: 16, 6a, 1a */
case 0xc8: { u8 v = FETCH(); COMPARE(x, v); break; }
case 0xad: { u8 v = FETCH(); COMPARE(y, v); break; }
case 0x3e: { u8 d = FETCH(), v = READ(DP(d)); COMPARE(x, v); break; }
case 0x7e: { u8 d = FETCH(), v = READ(DP(d)); COMPARE(y, v); break; }
case 0x1e: { ABSOLUTE; u8 v = READ(at); COMPARE(x, v); break; }
case 0x5e: { ABSOLUTE; u8 v = READ(at); COMPARE(y, v); break; }

/* Loads: 16. #i, 6a. d, 12a and 13. d+X and d+Y, 1a. !a, 3 and 4. !a+X and !a+Y */
#define LOAD(reg, from) NZ(reg = READ(from)); break
case 0xe8: NZ(a = FETCH()); break;
case 0xcd: NZ(x = FETCH()); break;
case 0x8d: NZ(y = FETCH()); break;
case 0xe4: { u8 d = FETCH(); LOAD(a, DP(d)); }
case 0xf8: { u8 d = FETCH(); LOAD(x, DP(d)); }
case 0xeb: { u8 d = FETCH(); LOAD(y, DP(d)); }
case 0xf4: { u8 d = FETCH(); IDLE(); LOAD(a, DP(d + x)); }
case 0xf9: { u8 d = FETCH(); IDLE(); LOAD(x, DP(d + y)); }
case 0xfb: { u8 d = FETCH(); IDLE(); LOAD(y, DP(d + x)); }
case 0xe5: { ABSOLUTE; LOAD(a, at); }
case 0xe9: { ABSOLUTE; LOAD(x, at); }
case 0xec: { ABSOLUTE; LOAD(y, at); }
case 0xf5: { ABSOLUTE; IDLE(); LOAD(a, at + x); }
case 0xf6: { ABSOLUTE; IDLE(); LOAD(a, at + y); }
case 0xe7: { u8 d = FETCH() + x; IDLE(); POINTER(d); LOAD(a, at); }       /* 9. [d+X] */
case 0xf7: { u8 d = FETCH(); POINTER(d); IDLE(); LOAD(a, at + y); }       /* 10. [d]+Y */
case 0xe6: PEEK(); LOAD(a, DP(x));                                        /* 14a. (X) */
case 0xbf: PEEK(); NZ(a = READ(DP(x))); IDLE(); x++; break;               /* 14b. (X)+ */

/* Stores. All but (X)+ and d,d read the place first: the table's cycles "3a", "4a" ... come after a read */
#define STORE(to, value) { u16 to_ = (to); DUMMY(to_); WRITE(to_, value); break; }
case 0xc4: { u8 d = FETCH(); STORE(DP(d), a) }
case 0xd8: { u8 d = FETCH(); STORE(DP(d), x) }
case 0xcb: { u8 d = FETCH(); STORE(DP(d), y) }
case 0xd4: { u8 d = FETCH(); IDLE(); STORE(DP(d + x), a) }
case 0xd9: { u8 d = FETCH(); IDLE(); STORE(DP(d + y), x) }
case 0xdb: { u8 d = FETCH(); IDLE(); STORE(DP(d + x), y) }
case 0xc5: { ABSOLUTE; STORE(at, a) }
case 0xc9: { ABSOLUTE; STORE(at, x) }
case 0xcc: { ABSOLUTE; STORE(at, y) }
case 0xd5: { ABSOLUTE; IDLE(); STORE(at + x, a) }
case 0xd6: { ABSOLUTE; IDLE(); STORE(at + y, a) }
case 0xc7: { u8 d = FETCH() + x; IDLE(); POINTER(d); STORE(at, a) }
case 0xd7: { u8 d = FETCH(); POINTER(d); IDLE(); STORE(at + y, a) }
case 0xc6: PEEK(); STORE(DP(x), a)
case 0xaf: PEEK(); IDLE(); WRITE(DP(x), a); x++; break;                   /* 14b. (X)+ */
case 0x8f: { u8 v = FETCH(), d = FETCH(); STORE(DP(d), v) }               /* 8. d,#i */
case 0xfa: { u8 s = FETCH(), v = READ(DP(s)), d = FETCH(); WRITE(DP(d), v); break; } /* 7b. d,d */

/* Words in the direct page: MOVW (6d), INCW and DECW (6e), CMPW (6c), ADDW and SUBW (6d) */
case 0xba: { u8 d = FETCH(); a = READ(DP(d)); IDLE(); y = READ(DP(d + 1)); n = y; z = a | y; break; }
case 0xda: { u8 d = FETCH(); DUMMY(DP(d)); WRITE(DP(d), a); MAY_BE_SLOW_NOW(d, 0) WRITE(DP(d + 1), y); break; }
case 0x3a: case 0x1a: {
  u8 d = FETCH(), low = READ(DP(d));
  i32 w = low + (op == 0x3a ? 1 : -1);
  WRITE(DP(d), w);
  MAY_BE_SLOW_NOW(d, low)
  w += READ(DP(d + 1)) << 8;
  WRITE(DP(d + 1), w >> 8);
  n = w >> 8 & 0xff;
  z = w & 0xffff;
  break;
}
case 0x5a: {
  u8 d = FETCH();
  i32 w = READ(DP(d));
  w |= READ(DP(d + 1)) << 8;
  w = (y << 8 | a) - w;
  c = w >= 0;
  n = w >> 8 & 0xff;
  z = w & 0xffff;
  break;
}
case 0x7a: case 0x9a: { /* H is the carry from bit 11 to bit 12 */
  u8 d = FETCH();
  i32 w = READ(DP(d));
  IDLE();
  w |= READ(DP(d + 1)) << 8;
  i32 ya = y << 8 | a, carry = 0;
  if (op == 0x9a) w ^= 0xffff, carry = 1;
  i32 sum = ya + w + carry;
  psw = (psw & ~0x48) | ((ya ^ w ^ sum) >> 9 & 0x08) | (~(ya ^ w) & (ya ^ sum) & 0x8000) >> 9;
  c = sum >> 16;
  a = (u8)sum;
  y = (u8)(sum >> 8);
  n = y;
  z = a | y;
  break;
}

/* Single bits and the carry, 18a and 18b: an address of 13 bits, and above it the number of the bit */
#define BIT_ADDRESS ABSOLUTE; i32 k = at >> 13; at &= 0x1fff; u8 v = READ(at)
case 0x0a: { BIT_ADDRESS; IDLE(); c |= v >> k & 1; break; }               /* OR1 */
case 0x2a: { BIT_ADDRESS; IDLE(); c |= ~(v >> k) & 1; break; }
case 0x4a: { BIT_ADDRESS; c &= v >> k & 1; break; }                       /* AND1 */
case 0x6a: { BIT_ADDRESS; c &= ~(v >> k) & 1; break; }
case 0x8a: { BIT_ADDRESS; IDLE(); c ^= v >> k & 1; break; }               /* EOR1 */
case 0xaa: { BIT_ADDRESS; c = v >> k & 1; break; }                        /* MOV1 */
case 0xca: { BIT_ADDRESS; IDLE(); WRITE(at, (v & ~(1 << k)) | (c & 1) << k); break; }
case 0xea: { BIT_ADDRESS; WRITE(at, v ^ 1 << k); break; }                 /* NOT1 */
case 0x0e: case 0x4e: { /* 1e. TSET1, TCLR1: the flags are those of a compare; the byte is read twice */
  ABSOLUTE;
  u8 v = READ(at);
  DUMMY(at);
  NZ((u8)(a - v));
  WRITE(at, op == 0x0e ? v | a : v & ~a);
  break;
}

/* Jumps, calls, stack */
case 0x5f: { ABSOLUTE; pc = at; break; }                                                   /* 1c. JMP */
case 0x1f: { ABSOLUTE; IDLE(); at += x; pc = READ(at); pc |= READ(at + 1) << 8; break; }   /* 2. JMP [!a+X] */
case 0x3f: { ABSOLUTE; IDLE(); PUSH(pc >> 8); PUSH(pc); IDLE(); IDLE(); pc = at; break; }  /* 1b. CALL */
case 0x4f: { u8 at = FETCH(); IDLE(); PUSH(pc >> 8); PUSH(pc); IDLE(); pc = 0xff00 | at; break; } /* 20f. PCALL */
case 0x0f:                                                                                 /* 20a. BRK */
  PEEK(); PUSH(pc >> 8); PUSH(pc); PUSH(GET_PSW()); IDLE();
  psw = (psw | 0x10) & ~0x04;
  pc = READ(0xffde);
  pc |= READ(0xffdf) << 8;
  break;
case 0x6f: PEEK(); IDLE(); pc = POP(); pc |= POP() << 8; break;                            /* 20g. RET */
case 0x7f: PEEK(); IDLE(); SET_PSW(POP()); pc = POP(); pc |= POP() << 8; break;            /* 20b. RETI */
case 0x0d: PEEK(); PUSH(GET_PSW()); IDLE(); break;                                         /* 20c. PUSH */
case 0x2d: PEEK(); PUSH(a); IDLE(); break;
case 0x4d: PEEK(); PUSH(x); IDLE(); break;
case 0x6d: PEEK(); PUSH(y); IDLE(); break;
case 0x8e: PEEK(); IDLE(); SET_PSW(POP()); break;                                          /* 20d. POP */
case 0xae: PEEK(); IDLE(); a = POP(); break;
case 0xce: PEEK(); IDLE(); x = POP(); break;
case 0xee: PEEK(); IDLE(); y = POP(); break;

#undef NZ
#undef GET_PSW
#undef SET_PSW
#undef DP
#undef STACK
#undef PUSH
#undef POP
#undef JUMP
#undef BRANCH
#undef ABSOLUTE
#undef POINTER
#undef OP_OR
#undef OP_AND
#undef OP_EOR
#undef COMPARE
#undef OP_CMP
#undef OP_ADC
#undef OP_SBC
#undef ALU
#undef DO_ASL
#undef DO_ROL
#undef DO_LSR
#undef DO_ROR
#undef DO_DEC
#undef DO_INC
#undef CHANGE
#undef BIT
#undef TCALL
#undef LOAD
#undef STORE
#undef BIT_ADDRESS
