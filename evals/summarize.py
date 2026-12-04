#!/usr/bin/env python3
"""Print a compact table from one or more `claude plugin eval --json` results.

usage: python3 -I evals/summarize.py <result.json> [...]

Per case and arm: runs where every grader passed, the mean weighted score,
and each grader's pass count. Then cost, time and turns.
"""
import json
import sys


def arm_rows(case):
    for arm in ('with', 'without'):
        runs = case['arms'].get(arm) or []
        if not runs:
            continue
        graders = {}
        for r in runs:
            for g in r['graders']:
                graders.setdefault(g['name'], [0, 0])
                graders[g['name']][0] += bool(g['passed'])
                graders[g['name']][1] += 1
        score = sum(float(r.get('score') or 0) for r in runs) / len(runs)
        passed = sum(1 for r in runs if all(g['passed'] for g in r['graders']))
        cost = sum(float(r.get('costUsd') or 0) for r in runs)
        turns = sum(int(r.get('turns') or 0) for r in runs) / len(runs)
        errors = sorted({str(r['error'])[:50] for r in runs if r.get('error')})
        yield arm, passed, len(runs), score, graders, cost, turns, errors


for path in sys.argv[1:]:
    d = json.load(open(path))
    print(f"{path}: ${d['costUsd']:.2f}, {d['durationSeconds']}s{' (PARTIAL)' if d.get('partial') else ''}")
    for case in d['cases']:
        for arm, passed, n, score, graders, cost, turns, errors in arm_rows(case):
            g = ', '.join(f'{k} {v[0]}/{v[1]}' for k, v in graders.items())
            err = f"  errors: {'; '.join(errors)}" if errors else ''
            print(f"  {case['name']:26} {arm:8} all-pass {passed}/{n}  score {score:.2f}  "
                  f"${cost:.2f}  {turns:.0f} turns  [{g}]{err}")
