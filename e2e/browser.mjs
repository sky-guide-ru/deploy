// Keep unrelated onboarding and live election toasts out of smoke interactions.
// These are the same localStorage values the UI writes after «Позже» / closing a toast.
export async function prepareContext(context, { electionKeys = [], deferSurvey = true } = {}) {
  await context.addInitScript(({ electionKeys, deferSurvey }) => {
    if (deferSurvey && !localStorage.getItem('sb-psurvey-ask')) {
      const now = Date.now();
      localStorage.setItem('sb-psurvey-ask', JSON.stringify({ asked: now, until: now + 86_400_000 }));
    }
    if (electionKeys.length) {
      const seen = JSON.parse(localStorage.getItem('sb-election-pop') || '[]');
      localStorage.setItem('sb-election-pop', JSON.stringify([...new Set([...seen, ...electionKeys])]));
    }
  }, { electionKeys, deferSurvey });
  // The server may not have election data at startup. Seed each real response before the UI sees it.
  await context.route('**/v1/election*', async route => {
    try {
      const response = await route.fetch();
      if (response.ok()) {
        const keys = electionPopupKeys(await response.json());
        await route.request().frame().evaluate(keys => {
          const seen = JSON.parse(localStorage.getItem('sb-election-pop') || '[]');
          localStorage.setItem('sb-election-pop', JSON.stringify([...new Set([...seen, ...keys])]));
        }, keys);
      }
      await route.fulfill({ response });
    } catch { await route.abort().catch(() => {}); }
  });
}

export function electionPopupKeys(election) {
  return [...new Set([election?.year, election?.lastResult?.year].filter(Number.isFinite))]
    .flatMap(year => [`open-${year}`, `final-${year}`, `result-${year}`]);
}
