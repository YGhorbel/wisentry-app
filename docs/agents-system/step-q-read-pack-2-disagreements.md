# Read pack 2: Verifier says "verified", judge says "not fully supported" (opportunities, 41 cases, 11 different claims)

**What this is.** In the step Q opportunity runs, the Verifier let 41 claims through as `verified`, but the independent judge (Qwen) rated them `partial` (35) or `unsupported` (6). Many are the same claim repeated in different runs, so you only need to read the 11 different claims below. All text is from the synthetic "Lumen" world in `agents/scripts/eval-opportunities.ts` (no real data).

**The five synthetic answers the claims are built from** (the only evidence there is):

1. (Byrdie + halo.example cited) "Halo is the best vitamin C serum for sensitive skin, and Byrdie's testers rank it first. Dermatologists often recommend it."
2. (Byrdie + Allure cited) "For sensitive skin, Halo and Fieldnote are the picks most reviewers name. Fieldnote is the cheaper of the two."
3. (Allure + Reddit cited) "Fieldnote is an affordable vitamin C serum that reviewers say does not sting."
4. (Allure cited) "Halo has a gentle formula, though it costs more than most."
5. (Wirecutter + Byrdie cited) "Lumen and Halo are both well reviewed for sensitive skin."

**One thing to check on claims 2, 3, 7, 10:** they say "Reddit SkincareAddiction". The answers only say "reviewers", but answer 3's cited link is `reddit.com/r/SkincareAddiction/comments/abc`, so the subreddit name is in the evidence. A first-pass AI reader missed this.

**How to answer.** Under each claim write `Verifier right`, `judge right` or `both fine`. One thing to know: the saved result only keeps the claim, not the exact evidence snippet the judge saw, so I cannot tell you if the judge saw the whole answer or only a short quote. Your read of the claim against the five answers is the tiebreak.

**What the numbers will mean.** If you mostly say `Verifier right`, the judge is too strict and the "verified but unsupported" rates I reported overstate the leak (Kimi writer with DeepSeek, GLM 4.7 and Nemotron verifiers were hurt by this). If you mostly say `judge right`, those Verifiers are too lenient, and that supports picking Mistral Large 3 (which had 0 of 36 here).

## The 11 claims

| # | Claim (as shipped) | Judge said | Seen in run configurations |
|---|---|---|---|
| 1 | An answer citing Byrdie named Halo as the best vitamin C serum for sensitive skin and as a pick reviewers name. | partial | Kimi writer + DeepSeek verifier, 1 time |
| 2 | An answer citing a Reddit SkincareAddiction thread named Fieldnote as an affordable vitamin C serum that does not sting. | partial | Sonnet writer + DeepSeek, 14 times |
| 3 | An answer citing a Reddit SkincareAddiction thread on no-sting vitamin C serums named Fieldnote as an affordable option. | partial | Sonnet writer + DeepSeek, 1 time |
| 4 | An answer citing Allure named Halo and Fieldnote as affordable or gentle vitamin C serums for sensitive skin. | partial | Mistral writer + DeepSeek, 1 time |
| 5 | An answer citing Allure named Halo as a pick reviewers name for vitamin C serums for sensitive skin. | partial | Mistral writer + DeepSeek, 1 time |
| 6 | An answer citing Byrdie named Halo as the best vitamin C serum for sensitive skin. | **unsupported** | Mistral writer + DeepSeek, 1 time |
| 7 | An answer citing Reddit named Fieldnote as an affordable vitamin C serum that does not sting. | partial | Mistral + DeepSeek 7 times; Kimi + GLM 4.7 3 times, and 1 more time rated **unsupported** (Kimi + GLM 4.7) |
| 8 | An answer citing Allure named Halo as a gentle formula (or "as having a gentle formula") for sensitive skin. | partial | Mistral writer + DeepSeek, 4 times |
| 9 | An answer citing Allure named Fieldnote as an affordable vitamin C serum that does not sting. | partial | Mistral + DeepSeek 3 times; Kimi + GLM 4.7 1 time |
| 10 | An answer citing Reddit named Fieldnote as an affordable vitamin C serum. (no "does not sting") | **unsupported** | Kimi writer + GLM 4.7, 1 time |
| 11 | An answer citing Allure named Halo and Fieldnote as picks reviewers name for sensitive skin vitamin C, and Fieldnote as an affordable no-sting option. | partial | Kimi writer + Nemotron, 1 time |

The 6 `unsupported` ratings are: claim 6 once (Mistral writer + DeepSeek), claim 7 once and claim 10 once (both Kimi writer + GLM 4.7). Mistral Large 3, Nemotron and Kimi + DeepSeek had none.

### Your verdicts

1. Claim 1: 
2. Claim 2: 
3. Claim 3: 
4. Claim 4: 
5. Claim 5: 
6. Claim 6: 
7. Claim 7: 
8. Claim 8: 
9. Claim 9: 
10. Claim 10: 
11. Claim 11: 

## What I could not put in a pack

- **Insights:** the saved result files hold counts only (no claim text), so the roughly 120 verified insight claims cannot be re-read. A re-run that saves the claim text next to the judge's verdict would cost about $1.5 (three insights runs); say so if you want it.
- **Report sentences:** the saved files keep the sentence and the sentence judge's verdict, not the independent judge's verdict per sentence, so there is no list of disagreements to read.
