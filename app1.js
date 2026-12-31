      "use strict";

      /* ================= 自我更新檢查 ================= */
      // WebView 可能快取舊版 index/app1（Pages max-age=600）：載入時抓最新
      // index.html 比對版本標記，不同就帶 ?v=<新版本> 重載一次強制更新。
      // 保留原 query（menu button 的 api/s/d 不可遺失），sessionStorage
      // 記錄已為哪個版本重載過防無限迴圈；抓取失敗照常運作不擋使用。
      var APP_VERSION = "20261231c";
      (function checkAppUpdate() {
        try {
          if (typeof fetch !== "function" || !location.replace) return;
          fetch("index.html", { cache: "no-store" })
            .then(function (r) { return r && r.ok ? r.text() : ""; })
            .then(function (html) {
              var m = /name="app-version"\s+content="([^"]+)"/.exec(html || "") ||
                      /content="([^"]+)"\s+name="app-version"/.exec(html || "");
              var latest = m && m[1];
              if (!latest || latest === APP_VERSION) return;
              try {
                if (sessionStorage.getItem("appReloadedFor") === latest) return;
                sessionStorage.setItem("appReloadedFor", latest);
              } catch (e) { /* sessionStorage 不可用仍重載一次靠 v 參數防迴圈 */ }
              var u = new URL(location.href);
              if (u.searchParams.get("v") === latest) return;
              u.searchParams.set("v", latest);
              location.replace(u.toString());
            })
            .catch(function () { /* 抓不到最新版就用現有版本照常運作 */ });
        } catch (e) { /* 自我更新檢查失敗不影響使用 */ }
      })();


      /* ================= 資料 ================= */
      function loadSnapshot() {
        try {
          var d = new URLSearchParams(location.search).get("d");
          if (!d) return null;
          var b64 = d.replace(/-/g, "+").replace(/_/g, "/");
          while (b64.length % 4) b64 += "=";
          var bin = atob(b64);
          var bytes = new Uint8Array(bin.length);
          for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          var json = new TextDecoder("utf-8").decode(bytes);
          var data = JSON.parse(json);
          if (!data || !data.group) return null;
          return data;
        } catch (e) {
          return null;
        }
      }

      var snapshot = loadSnapshot();
      var hasSnapshot = !!snapshot;
      // 後端 session：URL 參數 s 優先，其次快照的 session 欄位；沒有它 /api/* 會 401
      var sessionToken = null;
      try {
        sessionToken = new URLSearchParams(location.search).get("s") ||
          (snapshot && snapshot.session) || null;
      } catch (e) {
        sessionToken = (snapshot && snapshot.session) || null;
      }
      var S = snapshot || {
        group: { id: null, name: "分帳小幫手", currency: "TWD", purpose: "" },
        me: null, members: [], expenses: [], transfers: [],
        balances: [], settle: [], groups: []
      };
      // 邀請連結是後端給每個群組的雜湊亂碼
      // （https://t.me/fanfan_split_bot?start=join_<8 字元隨機碼>，
      // 舊群組的長碼連結也保持可用），
      // 直接採用該群組自己的 inviteLink，不再用群組 id 組 join_<id>
      // （舊寫法每個群組看起來都像寫死的 join_1，也猜得到別人的連結）。
      // 本機 optimistic 新群組（local-xxx）若已收到後端在建立回應
      // 直接回傳的正式連結就立刻顯示；還沒收到才回傳 null，
      // 邀請頁顯示「產生中」等回應/快照確認後自動換成正式連結。
      function validInviteLink(link) {
        if (!link) return null;
        var s = String(link).trim();
        return /^https:\/\/t\.me\/fanfan_split_bot\?start=join_(?:[A-Za-z0-9]{8}|[A-Za-z0-9_-]{16,})$/.test(s) ? s : null;
      }
      function isLocalGroup(g) {
        return !!g && (g.isLocal || /^local-/.test(String(g.id == null ? "" : g.id)));
      }
      function inviteLinkForGroup(g) {
        if (!g) return null;
        // 本機群組已有後端回傳的有效連結時不可擋掉，要立刻顯示
        return validInviteLink(g.inviteLink);
      }
      function syncInviteLink() {
        S.inviteLink = inviteLinkForGroup(S.group);
        return S.inviteLink;
      }
      function normalizeState(data) {
        var st = data || {};
        st.group = st.group || { id: null, name: "分帳", currency: "TWD", purpose: "" };
        st.members = st.members || [];
        st.expenses = st.expenses || [];
        st.transfers = st.transfers || [];
        st.balances = st.balances || [];
        st.settle = st.settle || [];
        st.groups = st.groups || [st.group];
        st.totalsByCurrency = (st.totalsByCurrency && typeof st.totalsByCurrency === "object") ? st.totalsByCurrency : {};
        st.personalByCurrency = (st.personalByCurrency && typeof st.personalByCurrency === "object") ? st.personalByCurrency : {};
        st.statsByMonth = (st.statsByMonth && typeof st.statsByMonth === "object") ? st.statsByMonth : null;
        // 群組自己的 inviteLink 為準；快照頂層 inviteLink 是目前群組的，
        // 群組物件缺連結時用頂層的補上（同 id 的 groups 項目也互相補），
        // 之後切換群組時連結跟著該群組走。
        var topInviteLink = validInviteLink(st.inviteLink);
        if (!inviteLinkForGroup(st.group)) {
          var sameInList = null;
          st.groups.forEach(function (g) {
            if (String(g.id) === String(st.group.id)) sameInList = g;
          });
          var fill = (sameInList && validInviteLink(sameInList.inviteLink)) || topInviteLink;
          if (fill) st.group.inviteLink = fill;
        }
        st.groups.forEach(function (g) {
          if (String(g.id) === String(st.group.id) && !validInviteLink(g.inviteLink) &&
              validInviteLink(st.group.inviteLink)) {
            g.inviteLink = st.group.inviteLink;
          }
        });
        st.inviteLink = inviteLinkForGroup(st.group);
        st.session = st.session || sessionToken || null;
        if (st.session) sessionToken = st.session;
        if (!st.me && st.members.length) st.me = st.members[0];
        return st;
      }
      S = normalizeState(S);
      initBalances();

      /* 本機 optimistic 狀態：API 回傳快照若還沒包含剛加入的虛擬成員 /
         自己 / 剛新增的支出，不可整包覆蓋把它弄不見；快照確認後才清除。
         快照有同名成員時以快照為準（id 可能不同，會同步修正勾選清單）。 */
      var pendingMembers = [];
      var pendingExpenses = [];
      var pendingGroups = [];
      function sameGroupId(a, b) { return a == null || b == null || String(a) === String(b); }
      function ensureBalanceRow(name) {
        if (!name) return;
        if (S.balances && !S.balances.some(function (b) { return b.name === name; })) {
          S.balances.push({ name: name, amount: 0 });
        }
        if (S.balancesByCurrency) {
          Object.keys(S.balancesByCurrency).forEach(function (cur) {
            var rows = S.balancesByCurrency[cur];
            if (!rows.some(function (b) { return b.name === name; })) {
              rows.push({ name: name, amount: 0 });
            }
          });
        }
      }
      function addToDraftSplit(id) {
        if (typeof draft === "undefined" || !draft || !draft.splitIds || !draft.splitIds.length) return;
        if (!draft.splitIds.some(function (x) { return String(x) === String(id); })) draft.splitIds.push(id);
      }
      function syncMemberCount() {
        if (S.group) S.group.memberCount = S.members.length;
        (S.groups || []).forEach(function (g) {
          if (S.group && String(g.id) === String(S.group.id)) g.memberCount = S.members.length;
        });
      }
      function rememberPendingMember(member, groupId) {
        if (!member || !member.name) return;
        var gid = groupId != null ? groupId : (S.group && S.group.id);
        if (!pendingMembers.some(function (p) { return p.name === member.name && sameGroupId(p.groupId, gid); })) {
          pendingMembers.push({ id: member.id, name: member.name, groupId: gid });
        }
      }
      // 即時把成員加進目前列表（不重複同名），並記住待快照確認
      function ensureMemberLocal(name, groupId, knownId) {
        var existing = null;
        S.members.forEach(function (m) { if (m.name === name) existing = m; });
        var member = existing || { id: knownId != null ? knownId : uid(), name: name, virtual: knownId == null };
        if (!existing) S.members.push(member);
        ensureBalanceRow(member.name);
        addToDraftSplit(member.id);
        syncMemberCount();
        rememberPendingMember(member, groupId);
        return member;
      }
      function expenseSignature(e) {
        var payer = expensePayer(e);
        var pays = expensePayments(e).map(function (pay) {
          return pay.name + ":" + pay.amount;
        }).sort().join(",");
        return [e.desc || "", expenseOriginalAmount(e), dateKey(e.date),
          payer ? payer.name : memberName(e.payer), e.currency || "",
          e.shares ? JSON.stringify(e.shares) : "", pays].join("|");
      }
      function rememberPendingExpense(local, groupId, actionId) {
        // 同一 actionId / 同一本機列只保留一筆，重送或重複點擊不可變兩筆
        pendingExpenses = pendingExpenses.filter(function (p) {
          if (actionId && p.actionId === actionId) return false;
          return String(p.expense.id) !== String(local.id);
        });
        var sig = expenseSignature(local);
        var baseline = S.expenses.filter(function (e) { return expenseSignature(e) === sig; }).length;
        pendingExpenses.push({ expense: local, groupId: groupId != null ? groupId : (S.group && S.group.id),
          signature: sig, baseline: baseline, actionId: actionId || local.actionId || null,
          createdAt: Date.now(), settled: false });
      }
      function removePendingExpense(actionId, localId) {
        pendingExpenses = pendingExpenses.filter(function (p) {
          if (actionId && p.actionId === actionId) return false;
          if (localId != null && String(p.expense.id) === String(localId)) return false;
          return true;
        });
      }
      function remapDraftIds(idMap) {
        if (typeof draft === "undefined" || !draft) return;
        if (draft.payerId != null && idMap[draft.payerId] != null) draft.payerId = idMap[draft.payerId];
        if (draft.payments) {
          var remappedPayments = {};
          Object.keys(draft.payments).forEach(function (k) {
            remappedPayments[idMap[k] != null ? idMap[k] : k] = draft.payments[k];
          });
          draft.payments = remappedPayments;
        }
        if (draft.paymentIds) {
          var seenPay = {};
          draft.paymentIds = draft.paymentIds.map(function (id) {
            return idMap[id] != null ? idMap[id] : id;
          }).filter(function (id) {
            if (seenPay[String(id)]) return false;
            seenPay[String(id)] = true;
            return true;
          });
        }
        if (draft.shares) {
          var remappedShares = {};
          Object.keys(draft.shares).forEach(function (k) {
            remappedShares[idMap[k] != null ? idMap[k] : k] = draft.shares[k];
          });
          draft.shares = remappedShares;
        }
        if (draft.lockedShares) {
          var remappedLocked = {};
          Object.keys(draft.lockedShares).forEach(function (k) {
            remappedLocked[idMap[k] != null ? idMap[k] : k] = draft.lockedShares[k];
          });
          draft.lockedShares = remappedLocked;
        }
        if (draft.splitIds) {
          var seen = {};
          draft.splitIds = draft.splitIds.map(function (id) {
            return idMap[id] != null ? idMap[id] : id;
          }).filter(function (id) {
            if (seen[String(id)]) return false;
            seen[String(id)] = true;
            return true;
          });
        }
      }
      function remapPendingExpenseIds(idMap) {
        pendingExpenses.forEach(function (p) {
          var e = p.expense;
          if (e.payerId != null && idMap[e.payerId] != null) e.payerId = idMap[e.payerId];
          if (e.splitWith) e.splitWith = e.splitWith.map(function (id) {
            return idMap[id] != null ? idMap[id] : id;
          });
          if (Array.isArray(e.payments)) {
            e.payments = e.payments.map(function (pay) {
              if (pay && pay.memberId != null && idMap[pay.memberId] != null) {
                return Object.assign({}, pay, { memberId: idMap[pay.memberId] });
              }
              return pay;
            });
          }
          if (e.shares && !Array.isArray(e.shares)) {
            var remapped = {};
            Object.keys(e.shares).forEach(function (k) {
              remapped[idMap[k] != null ? idMap[k] : k] = e.shares[k];
            });
            e.shares = remapped;
          }
        });
      }
      function mergePendingMembers() {
        var idMap = {};
        pendingMembers = pendingMembers.filter(function (p) {
          if (!sameGroupId(p.groupId, S.group && S.group.id)) return true;
          var found = null;
          S.members.forEach(function (m) { if (m.name === p.name) found = m; });
          if (found) {
            if (String(found.id) !== String(p.id)) idMap[p.id] = found.id;
            ensureBalanceRow(found.name);
            addToDraftSplit(found.id);
            return false;
          }
          S.members.push({ id: p.id, name: p.name, virtual: true });
          ensureBalanceRow(p.name);
          addToDraftSplit(p.id);
          return true;
        });
        remapPendingExpenseIds(idMap);
        remapDraftIds(idMap);
        syncMemberCount();
      }
      function mergePendingExpenses(authoritative) {
        var seenAction = {}, seenLocal = {};
        pendingExpenses = pendingExpenses.filter(function (p) {
          // 同一 actionId / 本機列去重，只留一筆
          if (p.actionId) {
            if (seenAction[p.actionId]) return false;
            seenAction[p.actionId] = true;
          }
          if (seenLocal[String(p.expense.id)]) return false;
          seenLocal[String(p.expense.id)] = true;
          if (!sameGroupId(p.groupId, S.group && S.group.id)) return true;
          var byId = S.expenses.some(function (e) {
            return String(e.id) === String(p.expense.id) ||
              (p.actionId && e.actionId === p.actionId);
          });
          var matches = S.expenses.filter(function (e) { return expenseSignature(e) === p.signature; }).length;
          if (byId || matches > p.baseline) return false;
          /* 手動重新整理是權威快照：已送出完成（settled）卻不在快照裡的
             本機列是假資料（後端沒記錄），以伺服器為準移除，不可每次
             同步又塞回來。還在送出中的列先保留，避免閃爍消失；
             sendData 模式無回應，超過 2 分鐘仍不在快照也視為假列移除。 */
          if (authoritative && (p.settled || Date.now() - (p.createdAt || 0) > 120000)) return false;
          S.expenses.unshift(p.expense);
          applyExpenseEffect(p.expense, 1);
          return true;
        });
      }
      /* 新建群組同理：optimistic 本機群組（local-xxx）若被還沒包含它的
         同步快照整包覆蓋，就會「出現一下就消失」。建立時記住本機群組，
         快照合併時若還沒有同名+同幣別+同用途的正式群組就保留本機群組；
         出現對應正式群組後移除 pending、以正式群組為準（正看著本機群組
         時 S.group 換成正式群組，邀請連結也跟著變成正式雜湊連結）。
         baselineIds 記建立前就存在的同名群組，避免拿舊群組誤認新群組。 */
      function groupMatchesPending(g, local) {
        return !!g && !isLocalGroup(g) &&
          String(g.name || "") === String(local.name || "") &&
          String(g.currency || "") === String(local.currency || "") &&
          String(g.purpose || "") === String(local.purpose || "");
      }
      function rememberPendingGroup(created) {
        var baselineIds = {};
        (S.groups || []).forEach(function (g) {
          if (String(g.id) !== String(created.id) && groupMatchesPending(g, created)) {
            baselineIds[String(g.id)] = true;
          }
        });
        if (S.group && String(S.group.id) !== String(created.id) &&
            groupMatchesPending(S.group, created)) {
          baselineIds[String(S.group.id)] = true;
        }
        pendingGroups = pendingGroups.filter(function (p) {
          return String(p.group.id) !== String(created.id);
        });
        pendingGroups.push({ group: created, baselineIds: baselineIds });
      }
      function mergePendingGroups(prevState) {
        if (!pendingGroups.length) return;
        var prevGroup = prevState && prevState.group;
        var claimed = {};
        pendingGroups = pendingGroups.filter(function (p) {
          var local = p.group;
          var formal = null;
          (S.groups || []).forEach(function (g) {
            if (formal || claimed[String(g.id)] || p.baselineIds[String(g.id)]) return;
            if (groupMatchesPending(g, local)) formal = g;
          });
          if (!formal && S.group && !claimed[String(S.group.id)] &&
              !p.baselineIds[String(S.group.id)] && groupMatchesPending(S.group, local)) {
            formal = S.group;
          }
          var viewingLocal = !!(prevGroup && String(prevGroup.id) === String(local.id));
          if (formal) {
            claimed[String(formal.id)] = true;
            // 建立回應先給的正式連結若快照還沒帶，沿用到正式群組，
            // 邀請頁不要又退回「產生中」
            if (!validInviteLink(formal.inviteLink) && validInviteLink(local.inviteLink)) {
              formal.inviteLink = local.inviteLink;
            }
            if (!(S.groups || []).some(function (g) { return String(g.id) === String(formal.id); })) {
              S.groups.push(formal);
            }
            // 本機群組期間加的成員/支出待確認項目，改掛正式群組 id
            pendingMembers.forEach(function (m) {
              if (String(m.groupId) === String(local.id)) m.groupId = formal.id;
            });
            pendingExpenses.forEach(function (e) {
              if (String(e.groupId) === String(local.id)) e.groupId = formal.id;
            });
            if (viewingLocal) {
              var snapshotIsFormal = S.group && String(S.group.id) === String(formal.id);
              if (!snapshotIsFormal && prevState) {
                // 快照的成員/支出是別的群組的，保留本機群組的明細，
                // 只把身分換成正式群組（含正式邀請連結）
                S.members = prevState.members || S.members;
                S.expenses = prevState.expenses || [];
                S.transfers = prevState.transfers || [];
                S.balances = prevState.balances || [];
                S.settle = prevState.settle || [];
                if (prevState.balancesByCurrency) S.balancesByCurrency = prevState.balancesByCurrency;
                if (prevState.settleByCurrency) S.settleByCurrency = prevState.settleByCurrency;
                if (prevState.totalsByCurrency) S.totalsByCurrency = prevState.totalsByCurrency;
                if (prevState.personalByCurrency) S.personalByCurrency = prevState.personalByCurrency;
              }
              S.group = formal;
              syncInviteLink();
            }
            return false;
          }
          // 快照還沒有正式群組：本機群組保留在清單，不被整包覆蓋弄消失
          if (!(S.groups || []).some(function (g) { return String(g.id) === String(local.id); })) {
            S.groups.push(local);
          }
          if (viewingLocal && prevState) {
            // 正看著本機群組：不要被快照拉回舊群組，明細也保留本機的
            S.members = prevState.members || S.members;
            S.expenses = prevState.expenses || [];
            S.transfers = prevState.transfers || [];
            S.balances = prevState.balances || [];
            S.settle = prevState.settle || [];
            if (prevState.balancesByCurrency) S.balancesByCurrency = prevState.balancesByCurrency;
            if (prevState.settleByCurrency) S.settleByCurrency = prevState.settleByCurrency;
            if (prevState.totalsByCurrency) S.totalsByCurrency = prevState.totalsByCurrency;
            if (prevState.personalByCurrency) S.personalByCurrency = prevState.personalByCurrency;
            S.group = local;
            syncInviteLink();
          }
          return true;
        });
      }

      /* ================= 工具 ================= */
      var SYMBOLS = { TWD: "NT$", JPY: "¥", KRW: "₩", USD: "$", EUR: "€", THB: "฿", CNY: "¥", HKD: "HK$" };
      var CUR_LABELS = { TWD: "台幣", JPY: "日幣", KRW: "韓幣", USD: "美金", EUR: "歐元", THB: "泰銖", CNY: "人民幣", HKD: "港幣" };
      function curLabel(cur) { return (CUR_LABELS[cur] || cur || "") + (cur ? " " + cur : ""); }
      function sym(cur) { return SYMBOLS[cur] || (cur ? cur + " " : ""); }
      function fmt(n) {
        var v = Math.round((Number(n) || 0) * 100) / 100;
        var neg = v < 0; v = Math.abs(v);
        var s = v.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 });
        return (neg ? "-" : "") + s;
      }
      function money(n, cur) { return sym(cur || S.group.currency) + fmt(n); }
      function esc(s) {
        return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
          return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
        });
      }
      function memberName(v) {
        for (var i = 0; i < S.members.length; i++) {
          if (String(S.members[i].id) === String(v)) return S.members[i].name;
        }
        return v;
      }
      var CAT_ICONS = {
        "餐飲": "🍴", "交通": "🚗", "住宿": "🏨", "購物": "🛍️", "娛樂": "🎮", "其他": "🧾",
        food: "🍴", transport: "🚗", hotel: "🏨", shopping: "🛍️", entertainment: "🎮", other: "🧾"
      };
      var CAT_LABELS = { food: "餐飲", transport: "交通", hotel: "住宿", shopping: "購物", entertainment: "娛樂", other: "其他" };
      function catIcon(c) { return CAT_ICONS[c] || "🧾"; }
      function catLabel(c) { return CAT_LABELS[c] || c || "其他"; }
      var AVATAR_COLORS = ["#3b82f6", "#f59e0b", "#ec4899", "#8b5cf6", "#14b8a6", "#f97316", "#06b6d4", "#84cc16"];
      function avatarColor(name) {
        var h = 0, s = String(name || "");
        for (var i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
        return AVATAR_COLORS[h % AVATAR_COLORS.length];
      }
      function initial(name) {
        var s = String(name || "?").trim();
        return s ? s.charAt(0).toUpperCase() : "?";
      }
      function avatarHtml(name, sm) {
        return '<div class="avatar' + (sm ? " sm" : "") + '" style="background:' +
          avatarColor(name) + ';color:#fff;border:none">' + esc(initial(name)) + "</div>";
      }
      function dateKey(d) {
        var s = String(d || "");
        var m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
        if (m) return m[1] + "-" + m[2] + "-" + m[3];
        var t = new Date(d);
        if (!isNaN(t)) return t.toISOString().slice(0, 10);
        return s;
      }
      function dateLabel(key) {
        var m = key.match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return key;
        return m[1] + "年" + Number(m[2]) + "月" + Number(m[3]) + "日";
      }

      function findMember(v) {
        if (v == null) return null;
        for (var i = 0; i < S.members.length; i++) {
          if (String(S.members[i].id) === String(v) || S.members[i].name === v) return S.members[i];
        }
        return null;
      }
      function expensePayer(e) { return findMember(e.payerId != null ? e.payerId : e.payer); }
      // 多人出錢：快照 expense.payments = [{memberId,name,amount}]（原始幣別）。
      // 沒有 payments 的舊支出，視為付款人一人出全額，舊流程不變。
      function expensePayments(e) {
        var out = [];
        if (e && Array.isArray(e.payments)) {
          e.payments.forEach(function (pay) {
            if (!pay) return;
            var amt = round2(Number(pay.amount) || 0);
            if (amt <= 0) return;
            var m = findMember(pay.memberId != null ? pay.memberId :
              (pay.id != null ? pay.id : pay.name));
            var name = m ? m.name : (pay.name || memberName(pay.memberId));
            if (!name) return;
            var existing = null;
            out.forEach(function (x) {
              if ((m && x.member && String(x.member.id) === String(m.id)) ||
                  (!m && !x.member && x.name === name)) existing = x;
            });
            if (existing) existing.amount = round2(existing.amount + amt);
            else out.push({ member: m, memberId: m ? m.id : pay.memberId, name: name, amount: amt });
          });
        }
        if (out.length) return out;
        var payer = e ? expensePayer(e) : null;
        var total = expenseOriginalAmount(e);
        if (total > 0 && (payer || (e && e.payer))) {
          return [{ member: payer, memberId: payer ? payer.id : e.payerId,
            name: payer ? payer.name : memberName(e.payer), amount: round2(total) }];
        }
        return out;
      }
      function hasMultiPayments(e) { return expensePayments(e).length > 1; }
      // 出錢最多的人（相容舊 payerId 欄位）；同額取清單中第一位
      function topPayerOf(payments) {
        var top = null;
        (payments || []).forEach(function (pay) {
          if (!top || pay.amount > top.amount) top = pay;
        });
        return top;
      }
      function expenseSplit(e) {
        var ids = e.splitWith || e.splitIds || null;
        if (ids && ids.length) {
          var out = [];
          ids.forEach(function (id) { var m = findMember(id); if (m && out.indexOf(m) < 0) out.push(m); });
          if (out.length) return out;
        }
        return S.members.slice();
      }
      function expenseCurrency(e) { return (e && e.currency) || S.group.currency || "TWD"; }
      // 原始幣別金額：後端 amount 可能是換算後帳本幣別（如 TWD 200 被換成
      // 952.38），頁面一律用 originalAmount 呈現/統計，不自己換算。
      function expenseOriginalAmount(e) {
        if (!e) return 0;
        var v = e.originalAmount != null ? Number(e.originalAmount) : Number(e.amount);
        return isFinite(v) ? v : 0;
      }
      function hasCustomShares(e) {
        if (!e || !e.shares) return false;
        if (Array.isArray(e.shares)) return e.shares.length > 0;
        return Object.keys(e.shares).some(function (k) { return Number(e.shares[k]) > 0; });
      }
      // 每人分攤：自訂金額 shares:{memberId:amount}（也容忍陣列格式），
      // 沒有 shares 就用 splitWith 均分。
      function expenseShares(e) {
        var out = [];
        if (hasCustomShares(e)) {
          if (Array.isArray(e.shares)) {
            e.shares.forEach(function (sh) {
              var m = findMember(sh.memberId != null ? sh.memberId : (sh.id != null ? sh.id : sh.name));
              var amt = Number(sh.amount != null ? sh.amount : sh.value) || 0;
              if (m && amt > 0) out.push({ member: m, amount: round2(amt) });
            });
          } else {
            Object.keys(e.shares).forEach(function (k) {
              var m = findMember(k);
              var amt = Number(e.shares[k]) || 0;
              if (m && amt > 0) out.push({ member: m, amount: round2(amt) });
            });
          }
          if (out.length) return out;
        }
        var split = expenseSplit(e);
        var total = expenseOriginalAmount(e);
        return split.map(function (m) {
          return { member: m, amount: split.length ? total / split.length : 0 };
        });
      }
      function myShareOf(e) {
        if (!hasCustomShares(e) && !(e.splitWith && e.splitWith.length)) {
          return Number(e.myShare) || 0;
        }
        if (!S.me) return Number(e.myShare) || 0;
        var found = expenseShares(e).filter(function (sh) {
          return String(sh.member.id) === String(S.me.id);
        })[0];
        return found ? round2(found.amount) : 0;
      }
      function round2(n) { return Math.round((Number(n) || 0) * 100) / 100; }
      // 依幣別分開算結餘：台幣和外幣不混算、不換算。
      // 正=應收（別人欠他）、負=應付。
      function computeBalancesByCurrency() {
        var by = {};
        function bucket(cur) {
          if (!by[cur]) {
            by[cur] = { map: {}, order: [] };
            S.members.forEach(function (m) { add(cur, m.name, 0); });
          }
          return by[cur];
        }
        function add(cur, name, amt) {
          if (!name) return;
          var b = bucket(cur);
          if (!(name in b.map)) { b.map[name] = 0; b.order.push(name); }
          b.map[name] += amt;
        }
        S.expenses.forEach(function (e) {
          var cur = expenseCurrency(e);
          // 多人出錢：每位出錢者各記自己出的金額（單人時即全額）
          expensePayments(e).forEach(function (pay) { add(cur, pay.name, pay.amount); });
          expenseShares(e).forEach(function (sh) { add(cur, sh.member.name, -sh.amount); });
        });
        S.transfers.forEach(function (t) {
          var cur = t.currency || S.group.currency || "TWD";
          var amt = Number(t.amount) || 0;
          var from = findMember(t.from), to = findMember(t.to);
          add(cur, from ? from.name : memberName(t.from), amt);
          add(cur, to ? to.name : memberName(t.to), -amt);
        });
        var out = {};
        Object.keys(by).forEach(function (cur) {
          out[cur] = by[cur].order.map(function (name) {
            return { name: name, amount: round2(by[cur].map[name]) };
          });
        });
        return out;
      }
      function computeBalances() {
        var by = computeBalancesByCurrency();
        return by[S.group.currency] || by[Object.keys(by)[0]] ||
          S.members.map(function (m) { return { name: m.name, amount: 0 }; });
      }
      // 最少轉帳次數：欠最多的人先付給應收最多的人
      function deriveSettle(balances) {
        var debtors = [], creditors = [];
        (balances || S.balances || []).forEach(function (b) {
          var amt = round2(b.amount);
          if (amt < -0.005) debtors.push({ name: b.name, amt: -amt });
          else if (amt > 0.005) creditors.push({ name: b.name, amt: amt });
        });
        debtors.sort(function (a, b) { return b.amt - a.amt; });
        creditors.sort(function (a, b) { return b.amt - a.amt; });
        var out = [], i = 0, j = 0;
        while (i < debtors.length && j < creditors.length) {
          var pay = round2(Math.min(debtors[i].amt, creditors[j].amt));
          if (pay > 0.005) out.push({ from: debtors[i].name, to: creditors[j].name, amount: pay });
          debtors[i].amt = round2(debtors[i].amt - pay);
          creditors[j].amt = round2(creditors[j].amt - pay);
          if (debtors[i].amt <= 0.005) i++;
          if (creditors[j].amt <= 0.005) j++;
        }
        return out;
      }
      function syncLegacyBalances() {
        var by = S.balancesByCurrency || {};
        var cur = S.group.currency;
        if (!by[cur]) cur = Object.keys(by)[0];
        S.balances = (cur && by[cur]) || S.members.map(function (m) { return { name: m.name, amount: 0 }; });
        S.settle = (cur && S.settleByCurrency && S.settleByCurrency[cur]) || deriveSettle(S.balances);
      }
      function refreshDerivedBalances() {
        S.balancesByCurrency = computeBalancesByCurrency();
        S.settleByCurrency = {};
        Object.keys(S.balancesByCurrency).forEach(function (cur) {
          S.settleByCurrency[cur] = deriveSettle(S.balancesByCurrency[cur]);
        });
        syncLegacyBalances();
      }
      function initBalances() {
        var hasBal = (S.balances || []).some(function (b) { return Math.abs(Number(b.amount) || 0) > 0.005; });
        var needsLocal = S.expenses.some(function (e) {
          return hasCustomShares(e) || hasMultiPayments(e) ||
            expenseCurrency(e) !== S.group.currency;
        }) || S.transfers.some(function (t) {
          return (t.currency || S.group.currency) !== S.group.currency;
        });
        if (needsLocal || (!hasBal && (S.expenses.length || S.transfers.length))) {
          // 有不均分或多幣別時自己依幣別算，不用快照的單一結餘
          refreshDerivedBalances();
        } else {
          S.balancesByCurrency = {};
          S.balancesByCurrency[S.group.currency || "TWD"] = S.balances;
          S.settle = deriveSettle(S.balances);
          S.settleByCurrency = {};
          S.settleByCurrency[S.group.currency || "TWD"] = S.settle;
        }
      }
      // 本機新增/編輯/刪除支出時，即時調整該幣別的結餘
      function applyExpenseEffect(e, sign) {
        if (!S.balancesByCurrency) {
          S.balancesByCurrency = {};
          S.balancesByCurrency[S.group.currency || "TWD"] =
            (S.balances && S.balances.length) ? S.balances
              : S.members.map(function (m) { return { name: m.name, amount: 0 }; });
          S.settleByCurrency = {};
        }
        var cur = expenseCurrency(e);
        if (!S.balancesByCurrency[cur]) {
          S.balancesByCurrency[cur] = S.members.map(function (m) { return { name: m.name, amount: 0 }; });
        }
        var rows = S.balancesByCurrency[cur];
        var map = {};
        rows.forEach(function (b) { map[b.name] = b; });
        function add(name, amt) {
          if (!name) return;
          if (!map[name]) { map[name] = { name: name, amount: 0 }; rows.push(map[name]); }
          map[name].amount = round2(map[name].amount + amt);
        }
        expensePayments(e).forEach(function (pay) { add(pay.name, pay.amount * sign); });
        expenseShares(e).forEach(function (sh) { add(sh.member.name, -sh.amount * sign); });
        if (!S.settleByCurrency) S.settleByCurrency = {};
        S.settleByCurrency[cur] = deriveSettle(rows);
        syncLegacyBalances();
      }

      function uid() { return "local-" + Date.now() + "-" + Math.floor(Math.random() * 1e9); }
      var toastTimer = null;
      function toast(msg) {
        var el = document.getElementById("toast");
        el.textContent = msg;
        el.classList.add("show");
        clearTimeout(toastTimer);
        toastTimer = setTimeout(function () { el.classList.remove("show"); }, 2400);
      }

      /* ================= Telegram 介接 ================= */
      var tg = (window.Telegram && window.Telegram.WebApp) || null;
      // 不要用 initData 判斷是否在 Telegram 內：用鍵盤按鈕開啟時
      // initData 可能為空，但 sendData 仍然可用。只要有 WebApp 且
      // sendData 是函式就直接送；真的沒有 Telegram 物件才走預覽彈窗。
      var inTG = !!(tg && typeof tg.sendData === "function");
      if (tg) {
        try { tg.ready(); tg.expand(); } catch (e) {}
        try { if (tg.setHeaderColor) tg.setHeaderColor("#20b24b"); } catch (e) {}
      }
      var initData = (tg && tg.initData) || "";
      function unwrapSnapshot(data) {
        if (!data || typeof data !== "object") return null;
        var snap = data.snapshot || data.state || data.data || data;
        if (!snap || typeof snap !== "object") return null;
        if (!snap.group && !snap.groups) return null;
        return snap;
      }
      function applySnapshot(data, actionType, opts) {
        if (data && data.session) sessionToken = data.session;
        var snap = unwrapSnapshot(data);
        if (!snap) return false;
        if (actionType) lastSyncAt = Date.now();
        // 自動同步不可覆蓋使用者正在編輯的支出表單（金額/說明/勾選）
        var editingExpense = !!(opts && opts.isSync && typeof currentPage !== "undefined" &&
          currentPage && currentPage.id === "pageAdd");
        var keepGroups = S.groups;
        var prevState = S;
        /* 自動同步防呆：同步快照若是另一個群組（例如後端回預設群組），
           而使用者正停在某群組的明細/新增支出頁，不可把目前群組與成員
           整包換掉——否則一點均分/自訂金額/平均填入重繪表單，就變成
           另一個群組的成員。保留目前群組的明細，只更新 groups 清單
           （與 session）；switch_group/create/leave/delete 等 action
           回應不是 isSync，不受此限，正常切換照常生效。本機群組
           （local-xxx）被同步快照的正式群組取代的既有流程由
           mergePendingGroups 處理（明細保留、身分換正式群組）。 */
        var inDetailOrAdd = (typeof detailActive !== "undefined" && detailActive) ||
          (typeof currentPage !== "undefined" && currentPage &&
           currentPage.id === "pageAdd");
        var syncGroupMismatch = !!(opts && opts.isSync && inDetailOrAdd &&
          prevState.group && prevState.group.id != null &&
          snap.group && snap.group.id != null &&
          String(prevState.group.id) !== String(snap.group.id));
        if (syncGroupMismatch) {
          snap = Object.assign({}, snap, {
            group: prevState.group,
            me: prevState.me,
            members: prevState.members,
            expenses: prevState.expenses,
            transfers: prevState.transfers,
            balances: prevState.balances,
            settle: prevState.settle,
            balancesByCurrency: prevState.balancesByCurrency,
            settleByCurrency: prevState.settleByCurrency,
            totalsByCurrency: prevState.totalsByCurrency,
            personalByCurrency: prevState.personalByCurrency,
            inviteLink: prevState.inviteLink
          });
        }
        S = normalizeState(snap);
        if (!S.groups.length && keepGroups) S.groups = keepGroups;
        mergePendingGroups(prevState);
        /* 成員 id 換正式 id 時（本機樂觀成員被快照確認），表單 draft 與
           待確認支出裡的舊 local id 要依姓名換成正式 id，否則儲存時
           送出 local-xxx 被後端 400 拒絕。 */
        if (prevState && prevState.group && S.group &&
            String(prevState.group.id) === String(S.group.id)) {
          var memberIdMap = {};
          (prevState.members || []).forEach(function (m) {
            var found = null;
            S.members.forEach(function (x) { if (x.name === m.name) found = x; });
            if (found && String(found.id) !== String(m.id)) memberIdMap[m.id] = found.id;
          });
          if (Object.keys(memberIdMap).length) {
            remapPendingExpenseIds(memberIdMap);
            remapDraftIds(memberIdMap);
          }
        }
        mergePendingMembers();
        initBalances();
        mergePendingExpenses(!!(opts && opts.authoritative));
        var inviteOpen = !!(typeof currentPage !== "undefined" && currentPage &&
          currentPage.id === "pageInvite" && currentPage.classList.contains("open"));
        if (actionType === "switch_group") { showDetail(); }
        else if (actionType === "create_group" && inviteOpen) {
          // 使用者已進新群組打開邀請頁等連結：保留邀請頁並重繪，
          // 不可被建立回應踢回首頁；邀請頁後方維持該群組明細
          showDetail();
          renderMembers();
        }
        else if (actionType === "create_group" || actionType === "leave_group" || actionType === "delete_group") { showHome(); }
        else if (detailActive) {
          renderHeader(); renderList();
          if (currentPage) {
            if (currentPage.id === "pageSettle") renderSettle();
            else if (currentPage.id === "pageStats") renderStats();
            else if (currentPage.id === "pageInvite") renderMembers();
            else if (currentPage.id === "pageAdd" && !editingExpense) renderAddForm();
          }
        } else { renderHome(); }
        // 邀請頁開著時一律重繪：本機群組確認成正式群組後，
        // 「邀請連結產生中…」要立刻換成正式雜湊連結
        if (typeof currentPage !== "undefined" && currentPage &&
            currentPage.id === "pageInvite" && currentPage.classList.contains("open")) {
          renderMembers();
        }
        return true;
      }
      // 頁面放穩定網址，後端網址由 URL 參數 api 傳入，api2 為備援。
      // 沒有 api 參數但在 Telegram 內（initData 存在）時——例如
      // BotFather Main Mini App（聊天列表外面的 Open）只開裸網址、
      // 不帶 api/s/d 參數——預設連釘死的自家後端，靠 initData
      // 驗證身分拿快照，否則會落入本機空狀態看不到帳本。
      // 不在 Telegram 內又沒 api 參數時走相對路徑（同源 /api/*，
      // 備援環境由 tunnel 同源提供頁面時靠這條通；純瀏覽器預覽
      // 沒有憑證，canSync 會擋下不會真的打 API）。
      // 安全：api/api2 只接受釘死的自家後端 exact origin
      // （Oracle 固定網域），共用 tunnel 後綴任何人都能申請子網域，
      // 不可當身分驗證；其他任意網址一律忽略，避免偽造連結把
      // session / 記帳資料送到攻擊者主機再重放。
      var PINNED_API_ORIGIN = "https://131-186-37-231.sslip.io";
      function parseApiParam(name) {
        try {
          var raw = new URLSearchParams(location.search).get(name) || "";
          if (!raw) return "";
          var u = new URL(raw);
          if (u.origin === PINNED_API_ORIGIN &&
              !u.username && !u.password &&
              (u.pathname === "/" || u.pathname === "")) {
            return u.origin;
          }
        } catch (e) {}
        return "";
      }
      var apiBase = parseApiParam("api") || (initData ? PINNED_API_ORIGIN : "");
      var apiBase2 = parseApiParam("api2");
      if (apiBase2 === apiBase) apiBase2 = "";
      function hasApiBase() { return !!(apiBase || apiBase2); }
      function apiPost(path, body) {
        var bases = [];
        if (apiBase) bases.push(apiBase);
        if (apiBase2) bases.push(apiBase2);
        if (!bases.length) bases.push("");
        // initData 是可重放的登入憑證（後端 HMAC 驗證、效期內有效），
        // 只准送往釘死的自家後端 origin 或同源相對路徑；其他任何
        // 目標一律清空。api/api2 參數本來就只接受釘死 origin
        // （parseApiParam），這裡再逐目標檢查一次是縱深防禦：
        // 日後若新增其他 base 來源，預設也不會把 initData 送出去。
        // session 只送往同樣受信任的目標，理由相同。
        function payloadFor(base) {
          if (base === "" || base === PINNED_API_ORIGIN) return JSON.stringify(body);
          return JSON.stringify(Object.assign({}, body, { initData: "", session: null }));
        }
        // Hedged request：先送主 api，1.2 秒沒回應就同時送備援 api2
        // 競速，先成功者勝出並 abort 另一條，不必等主 tunnel 20 秒
        // 逾時才切備援。action 帶唯一 actionId、後端冪等去重，
        // 競速重送不會重複執行。主線快速失敗（網路錯誤/5xx）則
        // 立刻送備援；4xx 是請求本身的問題，已收到就直接失敗，
        // 不等備援也不競速重試。
        return new Promise(function (resolve, reject) {
          var settled = false;
          var started = [false, false];
          var failed = [false, false];
          var ctrls = [null, null];
          var timers = [null, null];
          var hedgeTimer = null;
          function clearTimers() {
            if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
            timers.forEach(function (t, i) {
              if (t) { clearTimeout(t); timers[i] = null; }
            });
          }
          function abortOther(idx) {
            ctrls.forEach(function (c, i) {
              if (i !== idx && c) { try { c.abort(); } catch (e) {} }
            });
          }
          function succeed(idx, data) {
            if (settled) return;
            settled = true;
            clearTimers();
            abortOther(idx);
            // 勝出者設為主線，之後同步不再先等死掉/限速的 tunnel
            if (idx > 0 && bases[idx]) {
              var dead = apiBase;
              apiBase = bases[idx];
              apiBase2 = dead && dead !== apiBase ? dead : "";
            }
            resolve(data);
          }
          function fail(idx, err) {
            if (settled) return;
            failed[idx] = true;
            if (timers[idx]) { clearTimeout(timers[idx]); timers[idx] = null; }
            var status = err && err.status;
            if (status && status >= 400 && status < 500) {
              settled = true;
              clearTimers();
              abortOther(idx);
              reject(err);
              return;
            }
            var other = 1 - idx;
            if (bases.length > 1 && !started[other]) {
              if (hedgeTimer) { clearTimeout(hedgeTimer); hedgeTimer = null; }
              start(other);
              return;
            }
            if (bases.length === 1 || failed[other]) {
              settled = true;
              clearTimers();
              reject(err);
            }
            // 另一條還在跑：等它成功或失敗，不先判死
          }
          function start(idx) {
            if (settled || started[idx]) return;
            started[idx] = true;
            var ctrl = ("AbortController" in window) ? new AbortController() : null;
            ctrls[idx] = ctrl;
            // 免費 tunnel 限速時延遲可達數秒，單條逾時給 20 秒
            timers[idx] = ctrl ? setTimeout(function () { ctrl.abort(); }, 20000) : null;
            fetch(bases[idx] + path, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: payloadFor(bases[idx]),
              signal: ctrl ? ctrl.signal : undefined
            }).then(function (res) {
              // 後端錯誤（400 驗證失敗等）body 帶 {ok:false,error:"⚠️ …"}，
              // 必須把訊息帶出來顯示，不可只丟 HTTP 狀態把原因吞掉
              return res.json().catch(function () { return null; }).then(function (data) {
                if (!res.ok || (data && data.ok === false)) {
                  var err = new Error((data && (data.error || data.message)) ||
                    ("HTTP " + res.status));
                  err.status = res.status;
                  err.data = data;
                  throw err;
                }
                return data;
              });
            }).then(function (data) {
              succeed(idx, data);
            }, function (err) {
              fail(idx, err);
            });
          }
          start(0);
          if (bases.length > 1) {
            hedgeTimer = setTimeout(function () {
              hedgeTimer = null;
              if (!settled) start(1);
            }, 1200);
          }
        });
      }
      var ACTION_TOAST = {
        add_expense: "已新增支出", edit_expense: "已更新支出", delete_expense: "已刪除支出",
        join_group: "已加入帳本", add_member: "已加入成員", create_group: "已建立群組",
        leave_group: "已退出群組", delete_group: "已刪除群組", settle: "已標記為已付"
      };
      /* 同步失敗先自動重試（2/5/10/15 秒），連續失敗 5 次才顯示紅色提示，
         成功自動消失，不要一失敗就跳（tunnel 限速造成的慢回應不算斷線）。 */
      var syncInFlight = false, syncQueuedManual = false, lastSyncAt = 0;
      var syncFailCount = 0, syncRetryTimer = null;
      // 防競態序號：同步請求送出後若有 action 完成，代表那份同步快照
      // 是 action 之前讀的舊資料，不可覆蓋 action 的結果（新群組會消失）
      var actionDoneSeq = 0;
      var SYNC_RETRY_DELAYS = [2000, 5000, 10000, 15000];
      function noteSyncSuccess() {
        syncFailCount = 0;
        if (syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = null; }
        setSyncBanner(false);
        setRefreshSpinning(false);
      }
      function scheduleSyncRetry() {
        if (syncRetryTimer) clearTimeout(syncRetryTimer);
        var delay = syncFailCount <= SYNC_RETRY_DELAYS.length
          ? SYNC_RETRY_DELAYS[syncFailCount - 1] : 15000;
        setRefreshSpinning(true);
        syncRetryTimer = setTimeout(function () {
          syncRetryTimer = null;
          if (document.visibilityState !== "visible") { scheduleSyncRetry(); return; }
          fetchLatestState(false, { retry: true });
        }, delay);
      }
      function noteSyncFailure(manual) {
        syncFailCount++;
        if (syncFailCount >= 5) setSyncBanner(true);
        else if (manual) toast("連線不穩，正在自動重試…");
        scheduleSyncRetry();
      }
      /* /api/action 回應頂層帶 inviteLink 與 groupId（建立群組時
         連結在回應當下就給，不必等下一次同步快照）。收到就立刻
         套用到對應群組：groupId 指到的正式群組、待確認的本機
         群組（還是 local 也要顯示正式連結）、或目前群組；
         邀請頁開著就重繪。create_group 時目前群組可能還是舊
         群組，不可把新連結寫到舊群組上。 */
      function applyInviteLinkFromResponse(data, action) {
        var link = data && validInviteLink(data.inviteLink);
        if (!link) return false;
        var groupId = data.groupId != null ? data.groupId : null;
        var targets = [];
        function addTarget(g) {
          if (g && targets.indexOf(g) === -1) targets.push(g);
        }
        if (groupId != null) {
          if (S.group && String(S.group.id) === String(groupId)) addTarget(S.group);
          (S.groups || []).forEach(function (g) {
            if (String(g.id) === String(groupId)) addTarget(g);
          });
        }
        if (action && action.type === "create_group") {
          var matching = pendingGroups.filter(function (p) {
            return String(p.group.name || "") === String(action.name || "") &&
              String(p.group.currency || "") === String(action.currency || "") &&
              String(p.group.purpose || "") === String(action.purpose || "");
          });
          var pending = matching.length ? matching[matching.length - 1]
            : pendingGroups[pendingGroups.length - 1];
          if (pending) addTarget(pending.group);
          // 使用者已進新群組（邀請頁開著）而快照已把本機群組換成
          // 正式群組時，目前群組就是新群組
          if (!targets.length && typeof currentPage !== "undefined" && currentPage &&
              currentPage.id === "pageInvite" && currentPage.classList.contains("open")) {
            addTarget(S.group);
          }
        } else if (groupId == null ||
            (S.group && String(S.group.id) === String(groupId)) ||
            (action && action.groupId != null && S.group &&
             String(S.group.id) === String(action.groupId))) {
          addTarget(S.group);
        }
        if (!targets.length) return false;
        targets.forEach(function (g) { g.inviteLink = link; });
        syncInviteLink();
        if (typeof currentPage !== "undefined" && currentPage &&
            currentPage.id === "pageInvite" && currentPage.classList.contains("open")) {
          renderMembers();
        }
        return true;
      }
      var actionIdCounter = 0;
      function genActionId() {
        return Date.now().toString(36) + "-" + (++actionIdCounter).toString(36) +
          "-" + Math.floor(Math.random() * 1e9).toString(36);
      }
      function canUseApiTransport() {
        // 目標只可能是釘死後端或同源（見 apiPost），session 與
        // initData 任一即可驗證；Main Mini App 無 session 時靠 initData。
        return !!(initData || sessionToken);
      }
      function actionErrorMessage(err) {
        var msg = err && err.message ? String(err.message).replace(/^⚠️\s*/, "") : "";
        if (err && err.status === 401) return "驗證失敗，請回 bot 傳 /start 重新開啟 App";
        if (msg && !/^HTTP \d+$/.test(msg)) return msg;
        if (err && err.status) return "後端拒絕這次操作（HTTP " + err.status + "），請修正後再試一次";
        return "連線失敗，操作還沒完成，請檢查網路後再試一次";
      }
      /* 送出 action，回傳 Promise<{ok, transport, message?, error?}>。
         opts.onSuccess(data, applied) / opts.onError(err, message) / opts.quiet。
         關鍵修正：API 已送出後失敗（尤其 400 驗證失敗）不可再 fallback
         sendData——那會把同一個無效 action 再執行一次、錯誤訊息被吞掉，
         樂觀列還留在畫面假裝成功，使用者再送一次就變兩筆假資料。
         sendData 只在完全沒有 API 通道時當主要傳輸。 */
      function sendAction(action, opts) {
        opts = opts || {};
        // 每個 action 帶唯一 actionId：apiPost 競速重送用同一個，
        // 後端冪等去重不重複執行；呼叫端可傳入既有 actionId 重試同一筆
        if (!action.actionId) action = Object.assign({}, action, { actionId: genActionId() });
        // 有 initData 或 session 就走後端 API 同步（外面 Open 按鈕開也能同步）。
        if (canUseApiTransport()) {
          return apiPost("/api/action", { initData: initData, session: sessionToken, action: action }).then(function (data) {
            actionDoneSeq++;
            noteSyncSuccess();
            pendingExpenses.forEach(function (p) {
              if (p.actionId === action.actionId) p.settled = true;
            });
            // 連結先套用（邀請頁立刻顯示），快照套用後再套一次，
            // 避免快照還沒帶連結時把剛顯示的正式連結蓋掉
            applyInviteLinkFromResponse(data, action);
            // 成功回應的快照含正式列：先移除同 actionId 的樂觀列，
            // 避免快照列 + pending 列同時出現變兩筆
            if (action.type === "add_expense" && unwrapSnapshot(data)) {
              removePendingExpense(action.actionId);
            }
            var applied = applySnapshot(data, action.type);
            applyInviteLinkFromResponse(data, action);
            if (ACTION_TOAST[action.type] && !opts.quiet) toast(ACTION_TOAST[action.type]);
            if (opts.onSuccess) opts.onSuccess(data, applied);
            return { ok: true, transport: "api", data: data, action: action };
          }).catch(function (err) {
            var message = actionErrorMessage(err);
            if (opts.onError) opts.onError(err, message);
            else toast(message);
            return { ok: false, transport: "api", error: err, message: message, action: action };
          });
        }
        sendViaTelegram(action);
        if (opts.onSuccess) opts.onSuccess(null, false);
        return Promise.resolve({ ok: true, transport: inTG ? "telegram" : "preview", action: action });
      }
      function sendViaTelegram(action) {
        var payload = JSON.stringify(action);
        if (inTG) {
          try { tg.sendData(payload); return; } catch (e) { /* 落到預覽彈窗 */ }
        }
        document.getElementById("modalJson").textContent = JSON.stringify(action, null, 2);
        document.getElementById("modalMask").classList.add("open");
      }
      /* ---------- 同步：開啟 / 回前景 / 每 30 秒 / 手動重新整理 ----------
         別人加入、記帳後，本機畫面靠這裡拉最新快照更新，
         不必回 bot 重新 /start。編輯中的表單不被覆蓋（見 applySnapshot）。 */
      function canSync() {
        return !!(initData || sessionToken);
      }
      function setSyncBanner(show) {
        document.getElementById("syncBanner").classList.toggle("show", !!show);
      }
      function setRefreshSpinning(on) {
        var btn = document.getElementById("refreshBtn");
        if (btn) btn.classList.toggle("spinning", !!on);
      }
      var syncPromise = null;
      function fetchLatestState(manual, opts) {
        opts = opts || {};
        if (!canSync()) {
          // 連結帶了後端位址卻沒有 session：憑證已失效，要回 bot 重開。
          // 完全沒有後端資訊是預覽模式，不顯示連線中斷。
          if (hasApiBase()) setSyncBanner(true);
          else if (manual) toast("預覽模式無法同步，請從 Telegram 開啟");
          return Promise.resolve(false);
        }
        if (syncInFlight) {
          if (manual) syncQueuedManual = true;
          return syncPromise || Promise.resolve(false);
        }
        // 已排自動重試時，一般觸發（輪詢/回前景）不要插隊打亂重試節奏；
        // 手動重新整理（或儲存前強制同步）則取消等待、立刻試。
        if (syncRetryTimer && !manual && !opts.retry && !opts.force) return Promise.resolve(false);
        if ((manual || opts.force) && syncRetryTimer) { clearTimeout(syncRetryTimer); syncRetryTimer = null; }
        // 自動觸發太頻繁時略過；手動、自動重試與強制同步不受 4 秒節流影響
        if (!manual && !opts.retry && !opts.force && Date.now() - lastSyncAt < 4000) {
          return Promise.resolve(false);
        }
        syncInFlight = true;
        lastSyncAt = Date.now();
        setRefreshSpinning(true);
        var syncSeqAtSend = actionDoneSeq;
        // 同步要帶目前群組 id，後端才回這個群組的快照；沒帶會回預設
        // 群組，畫面就被換成另一個群組。只有正式數字 id 才帶，
        // 本機群組（local-xxx）後端還不認識，不帶。
        var stateBody = { initData: initData, session: sessionToken };
        var currentGroupId = S.group && S.group.id;
        if (currentGroupId != null && /^\d+$/.test(String(currentGroupId))) {
          stateBody.groupId = Number(currentGroupId);
        }
        syncPromise = apiPost("/api/state", stateBody).then(function (data) {
          syncInFlight = false;
          if (actionDoneSeq !== syncSeqAtSend) {
            // 同步送出後有 action 完成：這份快照較舊，丟棄並立刻拉新的，
            // 不可把剛建立的群組等新資料覆蓋掉
            noteSyncSuccess();
            lastSyncAt = 0;
            if (syncQueuedManual) { syncQueuedManual = false; return fetchLatestState(true); }
            return fetchLatestState(false, { retry: true });
          }
          // 手動重新整理 = 權威快照：不在快照裡的已完成樂觀列視為假資料移除
          var applied = applySnapshot(data, null, { isSync: true, authoritative: !!manual });
          if (applied) {
            noteSyncSuccess();
            if (manual) toast("已同步最新資料");
          } else {
            noteSyncFailure(manual);
          }
          if (syncQueuedManual) { syncQueuedManual = false; return fetchLatestState(true); }
          return applied;
        }).catch(function () {
          syncInFlight = false;
          noteSyncFailure(manual);
          if (syncQueuedManual) { syncQueuedManual = false; return fetchLatestState(true); }
          return false;
        });
        return syncPromise;
      }
      document.getElementById("modalClose").addEventListener("click", function () {
        document.getElementById("modalMask").classList.remove("open");
      });
      document.getElementById("modalMask").addEventListener("click", function (e) {
        if (e.target === this) this.classList.remove("open");
      });
      document.getElementById("modalCopy").addEventListener("click", function () {
        var text = document.getElementById("modalJson").textContent;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { toast("已複製 JSON"); });
        } else { toast("此環境不支援複製"); }
      });

      /* ================= 首頁渲染 ================= */
      var searchQuery = "";

      function renderHeader() {
        document.getElementById("groupName").textContent = S.group.name || "分帳";
        var btn = document.getElementById("membersBtn");
        btn.textContent = "群組成員" + (S.members.length ? "（" + S.members.length + "）" : "") + " ▾";
        if (document.getElementById("membersDropdown").classList.contains("open")) {
          renderMembersDropdown();
        }
      }
      function memberIsCreator(m) {
        if (!m) return false;
        if (m.isCreator || m.role === "creator" || m.role === "owner") return true;
        var g = S.group || {};
        var cid = g.creatorId != null ? g.creatorId : (g.ownerId != null ? g.ownerId : g.createdBy);
        if (cid != null && String(cid) === String(m.id)) return true;
        if (S.me && String(m.id) === String(S.me.id) && typeof isCreator === "function" && isCreator(g)) return true;
        return false;
      }
      function renderMembersDropdown() {
        var box = document.getElementById("membersDropdown");
        var head = '<div class="dd-head">目前成員（' + S.members.length + " 人）</div>";
        if (!S.members.length) {
          box.innerHTML = head + '<div class="dd-empty">還沒有成員</div>';
          return;
        }
        box.innerHTML = head + S.members.map(function (m) {
          var tags = "";
          if (memberIsCreator(m)) tags += '<span class="dd-tag creator">建立者</span>';
          if (m.virtual || m.isVirtual) tags += '<span class="dd-tag">虛擬成員</span>';
          return '<div class="dd-row">' + avatarHtml(m.name, true) +
            '<span class="dd-name">' + esc(m.name) +
            (S.me && String(m.id) === String(S.me.id) ? "（我）" : "") + tags + "</span></div>";
        }).join("");
      }
      function closeMembersDropdown() {
        document.getElementById("membersDropdown").classList.remove("open");
        document.getElementById("membersBtn").setAttribute("aria-expanded", "false");
      }
      document.getElementById("membersBtn").addEventListener("click", function (e) {
        e.stopPropagation();
        var box = document.getElementById("membersDropdown");
        var opening = !box.classList.contains("open");
        if (opening) {
          renderMembersDropdown();
          box.classList.add("open");
          this.setAttribute("aria-expanded", "true");
          fetchLatestState(); // 開名單時順手拉最新，別人剛加入也看得到
        } else {
          closeMembersDropdown();
        }
      });
      document.getElementById("membersDropdown").addEventListener("click", function (e) {
        e.stopPropagation();
      });
      document.addEventListener("click", function () { closeMembersDropdown(); });
      document.addEventListener("keydown", function (e) {
        if (e.key === "Escape") closeMembersDropdown();
      });
      document.getElementById("refreshBtn").addEventListener("click", function () {
        fetchLatestState(true);
      });

      function renderList() {
        var q = searchQuery.trim().toLowerCase();
        function matchExpense(e) {
          if (!q) return true;
          return [e.desc, memberName(e.payer), catLabel(e.category), expenseCurrency(e),
            expensePayments(e).map(function (pay) { return pay.name; }).join(" "),
            expenseShares(e).map(function (sh) { return sh.member.name; }).join(" ")
          ].join(" ").toLowerCase().indexOf(q) >= 0;
        }
        function matchTransfer(t) {
          if (!q) return true;
          return [memberName(t.from), memberName(t.to)].join(" ").toLowerCase().indexOf(q) >= 0;
        }
        var expenses = S.expenses.filter(matchExpense);
        var transfers = S.transfers.filter(matchTransfer);

        var byDate = {};
        transfers.forEach(function (t) {
          var k = dateKey(t.date);
          (byDate[k] = byDate[k] || { transfers: [], expenses: [] }).transfers.push(t);
        });
        expenses.forEach(function (e) {
          var k = dateKey(e.date);
          (byDate[k] = byDate[k] || { transfers: [], expenses: [] }).expenses.push(e);
        });
        var keys = Object.keys(byDate).sort().reverse();

        var list = document.getElementById("list");
        if (!keys.length) {
          list.innerHTML = '<div class="empty"><span class="big">' + (q ? "🔍" : "🧾") + "</span>" +
            (q ? "找不到符合「" + esc(searchQuery) + "」的紀錄" : "還沒有任何支出<br>按右下角 + 記第一筆") + "</div>";
        } else {
          var html = "";
          keys.forEach(function (k) {
            html += '<div class="datebar">' + esc(dateLabel(k)) + "</div>";
            byDate[k].transfers.forEach(function (t) {
              var from = memberName(t.from), to = memberName(t.to);
              html += '<div class="transfer">' + avatarHtml(from, true) +
                "<div><b>" + esc(from) + "</b> 已經付給 <b>" + esc(to) + "</b> " +
                esc(money(t.amount, t.currency || S.group.currency)) + " " +
                esc(t.currency || S.group.currency) + "</div></div>";
            });
            byDate[k].expenses.forEach(function (e) {
              var cur = expenseCurrency(e);
              var share = myShareOf(e);
              var payer = expensePayer(e);
              var detail = (!hasCustomShares(e) && !(e.splitWith && e.splitWith.length)) ? "" :
                expenseShares(e).map(function (sh) {
                  return esc(sh.member.name) + " " + esc(money(round2(sh.amount), cur));
                }).join("・");
              var pays = expensePayments(e);
              var payText = pays.length > 1
                ? pays.map(function (pay) {
                    return esc(pay.name) + " 出 " + esc(money(pay.amount, cur));
                  }).join("、") + "・共 " + esc(money(expenseOriginalAmount(e), cur)) + " " + esc(cur)
                : esc(payer ? payer.name : memberName(e.payer)) + " 先付 " +
                  esc(money(expenseOriginalAmount(e), cur)) + " " + esc(cur);
              html += '<div class="expense" role="button" tabindex="0" data-expense="' + S.expenses.indexOf(e) + '" aria-label="編輯支出">' +
                '<div class="cat">' + catIcon(e.category) + "</div>" +
                '<div class="main"><div class="desc">' + esc(e.desc || catLabel(e.category)) + "</div>" +
                '<div class="sub">' + payText +
                (hasCustomShares(e) ? "・自訂分攤" : "") + "</div>" +
                (detail ? '<div class="split-detail">' + detail + "</div>" : "") +
                "</div>" +
                '<div class="share' + (share ? "" : " zero") + '">' +
                (share ? esc(money(share, cur)) : "—") + "</div></div>";
            });
          });
          list.innerHTML = html;
        }

        list.querySelectorAll("[data-expense]").forEach(function (row) {
          function open() {
            var e = S.expenses[Number(row.getAttribute("data-expense"))];
            if (e) openEditExpense(e);
          }
          row.addEventListener("click", open);
          row.addEventListener("keydown", function (ev) {
            if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); open(); }
          });
        });
        var count = document.getElementById("searchCount");
        count.textContent = q ? ("找到 " + expenses.length + " 筆支出、" + transfers.length + " 筆轉帳") : "";
      }


      /* ================= 八隻主角群（原創 chibi 小動物） ================= */
      // 吉伊、小八、烏薩奇、栗子饅頭、海獺、飛鼠、古本、獅薩氛圍，排排站
      function chiikawaSvg() {
        var o = 'stroke="#6b5546" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"';
        function cheeks(cx) {
          return '<ellipse cx="' + (cx - 21) + '" cy="105" rx="9" ry="6" fill="#ffb7cd"/>' +
                 '<ellipse cx="' + (cx + 21) + '" cy="105" rx="9" ry="6" fill="#ffb7cd"/>';
        }
        function eyes(cx, heart) {
          if (heart) {
            function h(x) {
              return '<path d="M' + x + ' 98 c-5 -7 -14 -1 -9 6 l9 8 l9 -8 c5 -7 -4 -13 -9 -6 Z" fill="#e56b7f"/>';
            }
            return h(cx - 12) + h(cx + 12);
          }
          return '<circle cx="' + (cx - 11) + '" cy="95" r="3.4" fill="#3a2e28"/>' +
                 '<circle cx="' + (cx + 11) + '" cy="95" r="3.4" fill="#3a2e28"/>';
        }
        function mouth(cx, kind) {
          if (kind === "open") return '<ellipse cx="' + cx + '" cy="109" rx="5.5" ry="7" fill="#e56b7f" ' + o + '/>';
          if (kind === "line") return '<path d="M' + (cx - 5) + ' 108 q5 4 10 0" fill="none" ' + o + '/>';
          return '<path d="M' + (cx - 7) + ' 107 q3.5 4.5 7 0 q3.5 4.5 7 0" fill="none" ' + o + '/>';
        }
        function body(cx, fill) {
          return '<ellipse cx="' + cx + '" cy="94" rx="35" ry="40" fill="' + fill + '" ' + o + '/>' +
                 '<ellipse cx="' + (cx - 16) + '" cy="133" rx="10" ry="5.5" fill="' + fill + '" ' + o + '/>' +
                 '<ellipse cx="' + (cx + 16) + '" cy="133" rx="10" ry="5.5" fill="' + fill + '" ' + o + '/>';
        }
        var c = [42, 122, 202, 282, 362, 442, 522, 602];
        var g = "";
        // 1 吉伊：白色小倉鼠、圓耳朵
        g += '<g><circle cx="' + (c[0] - 23) + '" cy="60" r="11" fill="#fff" ' + o + '/>' +
             '<circle cx="' + (c[0] + 23) + '" cy="60" r="11" fill="#fff" ' + o + '/>' +
             body(c[0], "#ffffff") + cheeks(c[0]) + eyes(c[0]) + mouth(c[0]) + "</g>";
        // 2 小八：藍色蝴蝶結
        g += '<g>' + body(c[1], "#ffffff") +
             '<path d="M' + c[1] + ' 56 L' + (c[1] - 26) + ' 38 L' + (c[1] - 21) + ' 66 Z" fill="#5aa9dd" ' + o + '/>' +
             '<path d="M' + c[1] + ' 56 L' + (c[1] + 26) + ' 38 L' + (c[1] + 21) + ' 66 Z" fill="#5aa9dd" ' + o + '/>' +
             '<circle cx="' + c[1] + '" cy="56" r="7" fill="#3d8bc4" ' + o + '/>' +
             '<ellipse cx="' + (c[1] + 32) + '" cy="126" rx="7" ry="13" fill="#5aa9dd" ' + o + ' transform="rotate(24 ' + (c[1] + 32) + ' 126)"/>' +
             cheeks(c[1]) + eyes(c[1]) + mouth(c[1]) + "</g>";
        // 3 烏薩奇：黃色長耳兔
        g += '<g><ellipse cx="' + (c[2] - 14) + '" cy="32" rx="9" ry="27" fill="#ffe08a" ' + o + ' transform="rotate(-8 ' + (c[2] - 14) + ' 32)"/>' +
             '<ellipse cx="' + (c[2] + 14) + '" cy="32" rx="9" ry="27" fill="#ffe08a" ' + o + ' transform="rotate(8 ' + (c[2] + 14) + ' 32)"/>' +
             '<ellipse cx="' + (c[2] - 14) + '" cy="36" rx="4" ry="17" fill="#ffb7cd" transform="rotate(-8 ' + (c[2] - 14) + ' 36)"/>' +
             '<ellipse cx="' + (c[2] + 14) + '" cy="36" rx="4" ry="17" fill="#ffb7cd" transform="rotate(8 ' + (c[2] + 14) + ' 36)"/>' +
             body(c[2], "#fff3c4") + cheeks(c[2]) + eyes(c[2]) + mouth(c[2], "open") + "</g>";
        // 4 栗子饅頭：棕色栗子頭
        g += '<g>' + body(c[3], "#f7e3c3") +
             '<path d="M' + (c[3] - 35) + ' 90 a35 40 0 0 1 70 0 q-35 -17 -70 0 Z" fill="#a9714b"/>' +
             cheeks(c[3]) + eyes(c[3]) + mouth(c[3], "line") + "</g>";
        // 5 海獺：圍巾 + 額頭 X 疤
        g += '<g>' + body(c[4], "#f3e2c7") +
             '<path d="M' + (c[4] - 27) + ' 66 l9 9 M' + (c[4] - 18) + ' 66 l-9 9" ' + o + ' fill="none"/>' +
             cheeks(c[4]) + eyes(c[4]) + mouth(c[4], "line") +
             '<ellipse cx="' + c[4] + '" cy="121" rx="33" ry="10" fill="#ffffff" ' + o + '/></g>';
        // 6 飛鼠：大耳朵、藍色額點、蓬鬆尾巴
        g += '<g><ellipse cx="' + c[5] + '" cy="140" rx="17" ry="8" fill="#cfeaf8" ' + o + '/>' +
             '<ellipse cx="' + (c[5] - 29) + '" cy="60" rx="13" ry="18" fill="#fff" ' + o + ' transform="rotate(-22 ' + (c[5] - 29) + ' 60)"/>' +
             '<ellipse cx="' + (c[5] + 29) + '" cy="60" rx="13" ry="18" fill="#fff" ' + o + ' transform="rotate(22 ' + (c[5] + 29) + ' 60)"/>' +
             '<ellipse cx="' + (c[5] - 29) + '" cy="62" rx="6" ry="11" fill="#bfe3f5" transform="rotate(-22 ' + (c[5] - 29) + ' 62)"/>' +
             '<ellipse cx="' + (c[5] + 29) + '" cy="62" rx="6" ry="11" fill="#bfe3f5" transform="rotate(22 ' + (c[5] + 29) + ' 62)"/>' +
             body(c[5], "#ffffff") +
             '<circle cx="' + c[5] + '" cy="73" r="5" fill="#bfe3f5"/>' +
             cheeks(c[5]) + eyes(c[5]) + mouth(c[5]) + "</g>";
        // 7 古本：粉紅螃蟹鉗耳朵
        g += '<g><circle cx="' + (c[6] - 26) + '" cy="54" r="13" fill="#f7a8b8" ' + o + '/>' +
             '<circle cx="' + (c[6] + 26) + '" cy="54" r="13" fill="#f7a8b8" ' + o + '/>' +
             '<path d="M' + (c[6] - 26) + ' 42 l0 10 M' + (c[6] + 26) + ' 42 l0 10" ' + o + ' fill="none"/>' +
             body(c[6], "#ffe3e8") + cheeks(c[6]) + eyes(c[6]) + mouth(c[6]) + "</g>";
        // 8 獅薩：橘色鬃毛、愛心眼
        var mane = "";
        [[-30, 68], [-34, 94], [-28, 120], [30, 68], [34, 94], [28, 120], [-16, 52], [16, 52], [0, 48]].forEach(function (d) {
          mane += '<circle cx="' + (c[7] + d[0]) + '" cy="' + d[1] + '" r="13" fill="#f2a65a" ' + o + '/>';
        });
        g += "<g>" + mane + body(c[7], "#fff3c4") + cheeks(c[7]) + eyes(c[7], true) + mouth(c[7]) + "</g>";
        return '<svg viewBox="0 0 640 150" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="八隻可愛小動物排排站">' +
          '<ellipse cx="320" cy="141" rx="305" ry="8" fill="rgba(20,145,58,.16)"/>' + g + "</svg>";
      }
      document.querySelectorAll(".chi-scene").forEach(function (el) { el.innerHTML = chiikawaSvg(); });

      /* ================= 我的群組（首頁） ================= */
      var detailActive = false;
      var CARD_GRADIENTS = [
        "linear-gradient(180deg,#bfe8ff,#eaf8ee)",
        "linear-gradient(180deg,#ffd9e8,#fff4e0)",
        "linear-gradient(180deg,#d8f3c8,#eefbe7)",
        "linear-gradient(180deg,#e3dcff,#fdeef7)",
        "linear-gradient(180deg,#ffe9b8,#fff8e6)",
        "linear-gradient(180deg,#c8f0e8,#eefaf3)"
      ];
      function isCreator(g) {
        if (!g) return false;
        var candidates = [g];
        if (S.group && String(S.group.id) === String(g.id) && S.group !== g) candidates.push(S.group);
        for (var i = 0; i < candidates.length; i++) {
          var c = candidates[i];
          if (c.isCreator) return true;
          var cid = c.creatorId != null ? c.creatorId : (c.ownerId != null ? c.ownerId : c.createdBy);
          if (cid != null && S.me && String(cid) === String(S.me.id)) return true;
        }
        if (S.group && String(S.group.id) === String(g.id) && S.me) {
          var meMember = findMember(S.me.id);
          if (meMember && (meMember.isCreator || meMember.role === "creator" || meMember.role === "owner")) return true;
        }
        return false;
      }
      function allGroups() {
        var list = (S.groups || []).slice();
        if (hasSnapshot && S.group && S.group.id != null &&
            !list.some(function (g) { return String(g.id) === String(S.group.id); })) {
          list.unshift(S.group);
        }
        // 置頂排前面（後端已排序，這裡保底本機樂觀更新的順序）
        return list.map(function (g, i) { return [g, i]; })
          .sort(function (a, b) {
            return (b[0].pinned ? 1 : 0) - (a[0].pinned ? 1 : 0) || a[1] - b[1];
          })
          .map(function (p) { return p[0]; });
      }
      function showHome() {
        detailActive = false;
        closeMembersDropdown();
        document.getElementById("detailView").style.display = "none";
        document.getElementById("homeView").style.display = "";
        document.getElementById("homeCreate").style.display = "";
        fabEl.style.display = "none";
        renderHome();
        window.scrollTo(0, 0);
      }
      function showDetail() {
        detailActive = true;
        document.getElementById("homeView").style.display = "none";
        document.getElementById("homeCreate").style.display = "none";
        document.getElementById("detailView").style.display = "";
        fabEl.style.display = currentPage ? "none" : "";
        renderHeader(); renderList();
        window.scrollTo(0, 0);
      }
      function enterGroup(g) {
        if (String(g.id) === String(S.group.id) && hasSnapshot) {
          syncInviteLink();
          showDetail();
          fetchLatestState(); // 快照可能是舊的，進帳本先拉最新成員/支出
          return;
        }
        if (g.expenses || g.members || g.isLocal) {
          var keepGroups = S.groups;
          S = Object.assign({}, S, { group: g, groups: keepGroups });
          S.expenses = g.expenses || []; S.transfers = g.transfers || [];
          S.balances = g.balances || []; S.settle = g.settle || [];
          S.members = g.members || (S.me ? [S.me] : []);
          syncInviteLink(); // 連結跟著新群組走，不留舊群組的
          hasSnapshot = true;
          showDetail();
          return;
        }
        S.inviteLink = inviteLinkForGroup(g);
        sendAction({ type: "switch_group", groupId: g.id });
        if (!inTG) toast("已送出開啟「" + g.name + "」（預覽模式）");
      }
      function renderHome() {
        var myName = S.me ? S.me.name : "我";
        var ha = document.getElementById("homeAvatar");
        ha.textContent = initial(myName);
        ha.style.background = avatarColor(myName);
        ha.style.color = "#fff";
        var groups = allGroups();
        var grid = document.getElementById("groupGrid");
        document.getElementById("homeEmpty").style.display = groups.length ? "none" : "";
        grid.style.display = groups.length ? "" : "none";
        grid.innerHTML = groups.map(function (g, i) {
          var current = hasSnapshot && String(g.id) === String(S.group.id);
          var sub = [g.purpose || "帳本", g.currency || "",
            g.memberCount != null ? g.memberCount + "人" : "",
            isCreator(g) ? "我建立" : ""].filter(Boolean).join("・");
          return '<div class="group-card" role="button" tabindex="0" data-card="' + i + '" aria-label="' + esc(g.name) + '">' +
            '<div class="card-cover" style="background:' + CARD_GRADIENTS[i % CARD_GRADIENTS.length] + '">' + chiikawaSvg() + "</div>" +
            (g.pinned || current
              ? '<span class="card-badge">' + (g.pinned ? "📌 " : "") +
                (current ? "目前帳本" : "置頂") + "</span>"
              : "") +
            '<button type="button" class="card-menu" data-menu="' + i + '" aria-label="群組選項">⋯</button>' +
            '<div class="card-bar"><div class="card-name">' + esc(g.name) + '</div>' +
            '<div class="card-sub">' + esc(sub) + "</div></div></div>";
        }).join("");

        grid.querySelectorAll("[data-card]").forEach(function (card) {
          var g = groups[Number(card.getAttribute("data-card"))];
          var timer = null, longPressed = false;
          function start(e) {
            if (e.target.closest("[data-menu]")) return;
            longPressed = false;
            clearTimeout(timer);
            timer = setTimeout(function () {
              longPressed = true;
              if (tg && tg.HapticFeedback) { try { tg.HapticFeedback.impactOccurred("medium"); } catch (err) {} }
              openGroupSheet(g);
            }, 500);
          }
          function cancel() { clearTimeout(timer); }
          card.addEventListener("pointerdown", start);
          card.addEventListener("pointerup", cancel);
          card.addEventListener("pointerleave", cancel);
          card.addEventListener("pointercancel", cancel);
          card.addEventListener("contextmenu", function (e) { e.preventDefault(); openGroupSheet(g); });
          card.addEventListener("click", function (e) {
            if (e.target.closest("[data-menu]")) return;
            if (longPressed) { longPressed = false; return; }
            enterGroup(g);
          });
          card.addEventListener("keydown", function (e) {
            if (e.key === "Enter" || e.key === " ") { e.preventDefault(); enterGroup(g); }
          });
        });
        grid.querySelectorAll("[data-menu]").forEach(function (btn) {
          btn.addEventListener("click", function (e) {
            e.stopPropagation();
            openGroupSheet(groups[Number(btn.getAttribute("data-menu"))]);
          });
        });
      }
