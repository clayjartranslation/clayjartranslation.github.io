/* CTC forced alignment with optional "star" states that absorb speech which is
   not in the text. State sequence is built by the caller. */
#include <stdlib.h>
#include <string.h>
/* em: T x V log-probs. tok[s]: token id, -1 = star. skip[s]=1 if state s may be skipped
   (blank between different tokens, or star). path[t] receives the state index. */
int align(const float *em, int T, int V, const int *tok, const unsigned char *skip, int S,
          const float *star, int *path) {
  float *prev = malloc(sizeof(float) * S), *cur = malloc(sizeof(float) * S);
  unsigned char *bp = malloc((size_t)T * S);
  if (!prev || !cur || !bp) return -1;
  const float NEG = -1e30f;
  for (int s = 0; s < S; s++) prev[s] = NEG;
  for (int s = 0; s < S; s++) { prev[s] = tok[s] < 0 ? star[0] : em[tok[s]]; if (!skip[s]) break; }
  for (int t = 1; t < T; t++) {
    const float *e = em + (size_t)t * V;
    unsigned char *b = bp + (size_t)t * S;
    for (int s = 0; s < S; s++) {
      float best = prev[s]; int d = 0;
      if (s >= 1 && prev[s-1] > best) { best = prev[s-1]; d = 1; }
      if (s >= 2 && skip[s-1] && prev[s-2] > best) { best = prev[s-2]; d = 2; }
      if (s >= 3 && skip[s-1] && skip[s-2] && prev[s-3] > best) { best = prev[s-3]; d = 3; }
      cur[s] = best + (tok[s] < 0 ? star[t] : e[tok[s]]); b[s] = (unsigned char)d;
    }
    float *x = prev; prev = cur; cur = x;
  }
  int s = S - 1, bs = S - 1; float best = prev[S-1];
  while (s > 0 && skip[s]) { s--; if (prev[s] > best) { best = prev[s]; bs = s; } }
  s = bs;
  for (int t = T - 1; t >= 0; t--) { path[t] = s; if (t) s -= bp[(size_t)t * S + s]; }
  free(prev); free(cur); free(bp);
  return best > NEG / 2 ? 0 : -2;
}
