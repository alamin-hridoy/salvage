import csv, json, io, re
from datetime import datetime

import os
OUT = os.path.dirname(os.path.abspath(__file__))

header = ["issue_id","risk_level","owner","review_date","score","notes","parent_risk_id"]
rows = [
 ["10001","Low","jdoe","15/01/2025","3","Vendor contract review",""],
 ["10002","Medium","asmith","20/01/2025","7","Backup restore test","10001"],
 ["10003","High","jdoe","01/02/2025","9","","10001"],
 ["10004","Critical","asmith","05/02/2025","10","Escalated to CISO",""],
 ["10005","Low","jdoe","10/02/2025","2","Annual audit",""],
 ["10005","Low","jdoe","10/02/2025","2","Annual audit",""],
 ["10006","Medium","bwayne","12/02/2025","5","Supplier risk",""],
 ["10007","High","ghost","14/02/2025","8","Key person dependency",""],
 ["10008","Medium","jdoe","31/02/2025","4","Office lease",""],
 ["10009","Low","asmith","18/02/2025","n/a","Minor",""],
 ["10010","Extreme","jdoe","20/02/2025","6","Unknown level",""],
 ["10011","High","asmith","22/02/2025","7","Change freeze","10031"],
 ["10031","Medium","jdoe","25/02/2025","5","Orphan row",""],
 ["10040","Low","jdoe","26/02/2025","1","Deleted issue",""],
 ["20001","High","jdoe","27/02/2025","6","Ops risk",""],
 ["10012","Medium","jdoe","01/03/2025","5","Data retention",""],
 ["10012","High","jdoe","01/03/2025","5","Data retention",""],
 ["10013","Critical","jdoe","03/03/2025","9.5","Ransomware exposure","10004"],
 ["10014","low","JDOE","04/03/2025","3","Laptop encryption",""],
 ["10015","  High ","asmith","05/03/2025","8","Single region hosting",""],
 ["10016","Medium","jdoe","06/03/2025","5","Line one of the plan\n\nLine two of the plan",""],
 ["10017","Low","asmith","07/03/2025","2","Printer firmware",""],
 ["10018","High","jdoe","08/03/2025","7","Payroll cut-off","10017"],
 ["10019","Medium","asmith","09/03/2025","4","Contractor offboarding",""],
 ["10020","Low","jdoe","10/03/2025","1","Badge reader",""],
 ["10021","Critical","asmith","11/03/2025","10","Expired TLS certificate",""],
 ["10022","Medium","jdoe","12/03/2025","6","Shadow IT tools",""],
 ["10023","High","asmith","13/03/2025","8","Vendor lock-in","10022"],
 ["10024","Low","jdoe","14/03/2025","3","Meeting room bookings",""],
 ["10025","Medium","asmith","15/03/2025","5","Wiki permissions",""],
 ["10026","High","jdoe","16/03/2025","7","Release rollback plan","10025"],
 ["10027","Low","asmith","17/03/2025","2","Stale dashboards",""],
 ["10028","Medium","jdoe","18/03/2025","4","Phishing training",""],
 ["10029","High","asmith","19/03/2025","9","Unpatched build agents",""],
 ["10030","Medium","jdoe","20/03/2025","5","Audit evidence storage","10029"],
]

with open(f"{OUT}/risk-register-export.csv","w",newline="") as f:
    w = csv.writer(f, quoting=csv.QUOTE_MINIMAL, lineterminator="\n")
    w.writerow(header); w.writerows(rows)

id_map = [(str(10000+i), f"ACME-{i}") for i in range(1,31)] + [("20001","OPS-1"),("10040","ACME-999")]
with open(f"{OUT}/issue-id-map.csv","w",newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["dc_issue_id","issue_key"]); w.writerows(id_map)

user_map = [("jdoe","{{ADMIN_EMAIL}}"),("asmith","{{ADMIN_EMAIL}}"),("bwayne","nobody@example.invalid")]
with open(f"{OUT}/user-map.csv","w",newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["dc_user","email"]); w.writerows(user_map)

# ---- oracle (mirrors SPEC rules) ----
idmap = dict(id_map)
existing_keys = {f"ACME-{i}" for i in range(1,31)} | {"OPS-1"}
usermap = {k.lower(): v for k,v in user_map}
resolvable_emails = {"{{ADMIN_EMAIL}}"}
options = ["Low","Medium","High","Severe"]
option_map = {"Critical":"Severe"}
pre = {("ACME-1",0):"Low", ("ACME-2",3):7.0}
risk_option_projects = {"ACME"}  # only the ACME context of Risk level has options

T = ["risk_level","owner","review_date","score","notes","parent_risk_id","<constant>"]

def tf(t, raw):
    v = raw.strip()
    if t==0:
        v2 = option_map.get(v, v)
        for o in options:
            if o.lower()==v2.lower(): return ("ok", o)
        return ("err","UNKNOWN_OPTION")
    if t==1:
        e = usermap.get(v.lower())
        if e is None or e not in resolvable_emails: return ("err","UNKNOWN_USER")
        return ("ok","admin")
    if t==2:
        try: return ("ok", datetime.strptime(v,"%d/%m/%Y").strftime("%Y-%m-%d"))
        except ValueError: return ("err","BAD_DATE")
    if t==3:
        try: return ("ok", float(v))
        except ValueError: return ("err","BAD_NUMBER")
    if t==4: return ("ok", v)
    if t==5:
        if re.fullmatch(r"\d+", v):
            k = idmap.get(v)
            return ("ok",k) if k else ("err","NOT_IN_ID_MAP")
        return ("ok", v)
    if t==6: return ("ok","Risk Register DC 4.2")

cells = {}
for rn, r in enumerate(rows, start=1):
    k = idmap.get(r[0])
    loc = None
    if k is None: loc = "NOT_IN_ID_MAP"
    elif k not in existing_keys: loc = "ISSUE_NOT_FOUND"
    for t in range(7):
        if loc:
            cells[(rn,t)] = {"issue":k, "status":"ERROR","code":loc}; continue
        raw = "x" if t==6 else r[t+1]
        if t<6 and raw.strip()=="":
            cells[(rn,t)] = {"issue":k,"status":"SKIP","code":None}; continue
        st, val = tf(t, raw)
        if st=="err":
            cells[(rn,t)] = {"issue":k,"status":"ERROR","code":val}; continue
        if t==0 and k.split("-")[0] not in risk_option_projects:
            cells[(rn,t)] = {"issue":k,"status":"ERROR","code":"UNKNOWN_OPTION"}; continue
        cells[(rn,t)] = {"issue":k,"status":"PENDING","val":val}

# duplicates
from collections import defaultdict
groups = defaultdict(list)
for (rn,t),c in cells.items():
    if c["status"]=="PENDING": groups[(c["issue"],t)].append(rn)
for (issue,t), rns in groups.items():
    rns.sort()
    vals = {json.dumps(cells[(rn,t)]["val"]) for rn in rns}
    if len(rns)>1 and len(vals)>1:
        for rn in rns: cells[(rn,t)].update(status="CONFLICT", code="DUPLICATE_DIFFERENT")
        continue
    for i,rn in enumerate(rns):
        c = cells[(rn,t)]
        if i>0: c.update(status="NOOP", code="DUPLICATE_SAME"); continue
        if pre.get((issue,t)) == c["val"]: c.update(status="NOOP", code="ALREADY_EQUAL")
        else: c.update(status="OK", code=None)

from collections import Counter
by_status = Counter(c["status"] for c in cells.values())
by_code = Counter(c["code"] for c in cells.values() if c["code"] and c["status"] in ("ERROR","CONFLICT"))
ok_issues = sorted({c["issue"] for c in cells.values() if c["status"]=="OK"}, key=lambda s:(s.split("-")[0], int(s.split("-")[1])))

with open(f"{OUT}/expected-cells.csv","w",newline="") as f:
    w = csv.writer(f, lineterminator="\n"); w.writerow(["row_no","target_idx","target","issue_key","status","code"])
    for (rn,t) in sorted(cells):
        c = cells[(rn,t)]; w.writerow([rn,t,T[t],c["issue"] or "",c["status"],c["code"] or ""])

summary = {
  "rows": len(rows), "targets": 7, "cells": len(cells),
  "byStatus": dict(sorted(by_status.items())),
  "problemsByCode": dict(sorted(by_code.items())),
  "issuesWithChanges": len(ok_issues),
  "applyExpectation": {"APPLIED": by_status["OK"], "note": "assuming Jira accepts every write on the seeded demo site"}
}
with open(f"{OUT}/expected-dry-run.json","w") as f: json.dump(summary,f,indent=2); f.write("\n")
print(json.dumps(summary, indent=2))
