# Agent team: skills map

Read by the setup session (`docs/prompts/agent-team-handoff-prompt.md`). Written 2026-11-17 from the installed skill list.

## How agents use skills

- **Preload a core set.** Each agent's frontmatter `skills:` lists the 5–8 skills it uses on most tasks. Every preloaded skill costs context on every run, so keep this list short.
- **Load the rest on demand.** Every agent gets the `Skill` tool and the table below in its instructions, as "when the task is X, load skill Y". That way every listed skill is usable without bloating context. Check in the subagent docs that `Skill` can be granted to a subagent and that `skills:` preloads. Adjust the setup if either is not true.
- **Disabled skills.** 407 skills are switched off in `.claude/settings.local.json` (`skillOverrides`). None of them are rampstack or marketing skills. The AWS skills are `name-only`. An agent cannot use a skill that is off. If one listed here turns out to be off, tell the founder and do not re-enable it yourself.
- **Read before listing.** Read each skill's `SKILL.md` before naming it in an agent file. Drop any skill that sends, posts, pays or calls a third-party service on its own (Composio, Rube, Apify and the like), or reword its use as "draft only".
- **Outward actions stay drafts.** Anything that would send or spend (email sequences, ads, PR outreach, social posts, cold email, SMS) produces a draft or plan. Sending or spending needs the founder's yes in Telegram.

## rampstack-skills (107): every skill has an owner

| Agent | Preload (core) | On demand |
|---|---|---|
| `cos` | `rampstack-skills:stakeholder-communication`, `rampstack-skills:sprint-operations` | `after-action-report`, `dispatch-authoring`, `ticket-authoring`, `team-onboarding-playbook`, `skill-creation-walkthrough`, `documentation-strategy` |
| `arch` | `rampstack-skills:code-review-web`, `rampstack-skills:dependency-management` | `integration-orchestrator`, `oss-contribution-research`, `vendor-evaluation`, `content-migration`, `internationalization` |
| `research` | `rampstack-skills:discovery-research-synthesis`, `rampstack-skills:evidence-based-reviews` | `oss-contribution-research`, `vendor-evaluation`, `user-feedback-aggregation` |
| `design` | `rampstack-skills:information-architecture`, `rampstack-skills:journey-mapping`, `rampstack-skills:design-system`, `rampstack-skills:ux-research` | `accessibility-audit`, `usability-testing`, `design-standards`, `art-direction`, `creative-direction`, `creative-brief`, `creative-brief-selector`, `brand-identity`, `brand-style-guide`, `brand-archetype-system`, `brand-discovery`, `brand-ideation`, `logo-design` (proposals only; logos in `public/brand/` are never modified), `onboarding-wizard-design`, `interactive-product-tour`, `multi-step-form-design`, `form-strategy`, `calculator-design`, `comparison-tool-design`, `product-configurator-design`, `quiz-and-assessment-design`, `scheduler-and-booking-design`, `chatbot-flow-design`, `upgrade-flow-design`, `competitor-experience-audit`, `media-asset-management`, `frontend-component-build` (specs for `eng`) |
| `cloud` | `rampstack-skills:cost-optimization`, `rampstack-skills:security-baseline`, `rampstack-skills:monitoring-and-alerting` | `backup-and-disaster-recovery`, `incident-response`, `performance-optimization`, `domain-strategy`, `launch-runbook` |
| `qa` | `rampstack-skills:qa-testing`, `rampstack-skills:code-review-web` | `editorial-qa`, `accessibility-audit`, `performance-optimization`, `feature-flagging`, `launch-runbook`, `after-action-report` |
| `eng` | none (works from `eng`'s plan) | `frontend-component-build`, `feature-flagging`, `product-analytics-setup`, `internationalization`, `integration-orchestrator` |
| `pm` | `rampstack-skills:pm-spec-writing`, `rampstack-skills:roadmap-planning`, `rampstack-skills:jtbd-framing`, `rampstack-skills:okr-design` | `information-architecture`, `journey-mapping`, `feature-launch-playbook`, `beta-program-management`, `user-feedback-aggregation`, `discovery-research-synthesis`, `funnel-flow-architecture`, `product-analytics-setup`, `analytics-strategy`, `experiment-design`, `experimentation-analytics`, `experimentation-platform-orchestrator`, `data-warehouse-experimentation`, `vertical-site-conventions`, `upgrade-flow-design`, `ticket-authoring` |
| `growth` | `rampstack-skills:seo-aeo-geo`, `rampstack-skills:seo-audit-orchestration`, `rampstack-skills:content-strategy`, `rampstack-skills:cro-optimization` | `seo-technical`, `seo-onpage`, `seo-offpage`, `seo-keyword`, `seo-keyword-gap-audit`, `seo-competitor`, `seo-content-audit`, `seo-content-gap-audit`, `seo-backlink-audit`, `seo-rank-tracking`, `seo-site-health-audit`, `seo-traffic-diagnosis`, `programmatic-seo`, `pillar-content-architecture`, `content-brief-authoring`, `content-and-copy`, `landing-page-copy`, `long-form-content-frameworks`, `content-distribution`, `content-repurposing`, `content-refresh-system`, `ai-content-collaboration`, `brand-voice`, `lead-magnet-design`, `email-sequences`, `email-deliverability`, `paid-media-strategy`, `ads-creative-development`, `ads-performance-analytics`, `funnel-flow-architecture`, `experiment-design`, `competitor-experience-audit` |

## marketing-skills (53): every skill has an owner

| Agent | Preload (core) | On demand |
|---|---|---|
| `pm` | `marketing-skills:pricing`, `marketing-skills:product-marketing` | `customer-research`, `onboarding`, `paywalls`, `signup`, `churn-prevention`, `offers`, `site-architecture`, `revops`, `analytics` |
| `growth` | `marketing-skills:marketing-plan`, `marketing-skills:competitor-profiling`, `marketing-skills:ai-seo`, `marketing-skills:copywriting` | `competitors`, `seo-audit`, `programmatic-seo`, `schema`, `link-building`, `directory-submissions`, `content-strategy`, `copy-editing`, `cro`, `ab-testing`, `conversion-tracking`, `attribution`, `analytics`, `launch`, `marketing-ideas`, `marketing-loops`, `marketing-psychology`, `marketing-council`, `reverse-engineer-marketing`, `lead-magnets`, `free-tools`, `popups`, `referrals`, `co-marketing`, `community-marketing`, `influencer-marketing`, `public-relations`, `events`, `social`, `video`, `image`, `aso`, `ads`, `ad-creative`, `emails`, `sms`, `cold-email`, `prospecting`, `sales-enablement` (everything outward is a draft) |
| `design` | none | `image`, `popups`, `signup`, `onboarding` (layout and flow side) |
| `research` | none | `customer-research`, `reverse-engineer-marketing` |
| `qa` | none | `conversion-tracking`, `copy-editing` (copy rules check) |

## Other installed skills, by agent (the most useful; any enabled skill can still be loaded on demand)

| Agent | Skills |
|---|---|
| All | `concise-planning`, `avoid-ai-writing`, the new shared `wisentry-telegram-style` |
| `cos` | `superpowers:writing-plans`, `superpowers:dispatching-parallel-agents`, `internal-comms-anthropic`, `team-collaboration-standup-notes`, `ecc:project-flow-ops` |
| `arch` | `ecc:codebase-onboarding`, `ecc:repo-scan`, `architecture-decision-records`, `audit-context-building`, `oss-hunter`, `graphify`, `c4-architecture-c4-architecture`, `system-design-skills:system-design`, `mastra-skills:mastra-guide` |
| `research` | `deep-research`, `ecc:research-ops`, `ecc:search-first`, `last30days`, `search-specialist`, `citation-management`, `ecc:scientific-thinking-literature-review` |
| `design` | `impeccable`, `ui-ux-pro-max`, `baseline-ui`, `web-design-guidelines`, `kpi-dashboard-design`, project skills `frontend-design`, `accessibility`, `web-quality-audit`, `shadcn` |
| `cloud` | `aws-well-architected-review`, `aws-cost-optimizer`, `aws-security`, `aws-iam`, `aws-cdk`, `aws-observability`, `cdk-patterns` |
| `qa` | `superpowers:verification-before-completion`, `ecc:verification-loop`, `llm-evaluation`, `agent-evaluation`, `ecc:ai-regression-testing`, `mastra-skills:mastra-evals`, `webapp-testing`, `create-pr`, `iterate-pr`, `superpowers:finishing-a-development-branch`, `superpowers:receiving-code-review` |
| `eng` | `superpowers:test-driven-development`, `superpowers:executing-plans`, `superpowers:using-git-worktrees`, `mastra-skills:*` (the one matching the brick), `postgres-best-practices`, `drizzle-orm-expert`, `nextjs-best-practices`, project `add-site-content` |
| `pm` | `product-manager-toolkit`, `ecc:product-lens`, `ecc:product-capability`, `ecc:plan-prd`, `startup-metrics-framework`, `pricing-strategy` |
| `growth` | `competitive-landscape`, `ecc:market-research`, `seo-geo`, `ai-seo`, `launch-strategy`, `market-sizing-analysis` |

**Do not use:**
- `telegram-automation` (Composio)
- any `apify-*` skill (off, and runs paid third-party scrapers)
- claude-flow, swarm, sparc, flow-nexus, consensus skills and agents
- OpenDesign agents (`builder`, `designer`, `reviewer`)
- orchestrator skills (`bullmq-specialist`, `inngest`, `trigger-dev`, `temporal-*`)
