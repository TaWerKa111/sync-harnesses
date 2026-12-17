## GPT-6.3 Astra as primary agent

Apply these exceptions to shared workflow defaults only if you can confirm you are the top-level agent running `gpt-6.3-astra`. Other models and all subagents keep the shared defaults.

- Own implementation and fixes. Delegate when doing so improves quality, speed or cost. Keep existing role assignments and budgets for delegated work.
- Request independent review for high-risk changes or when it would materially improve confidence.
- Derive acceptance criteria from the request. Verify the result directly, including rendered output or interactions when relevant and permitted. Fix and recheck failures.
- Use automatic context management. Skip optional workflow thresholds for retries, turns and compaction in your own session. Respect explicit limits and project requirements.
- Report the outcome, verification evidence and unresolved limitations.
