"use strict";

      /* ---------- 長按選單：退出 / 刪除 ---------- */
      var sheetGroup = null, pendingConfirm = null;
      function openGroupSheet(g) {
        sheetGroup = g;
        document.getElementById("sheetTitle").textContent = g.name || "群組";
        document.getElementById("sheetPin").textContent =
          g.pinned ? "📌 取消置頂" : "📌 置頂帳本";
        var creator = isCreator(g);
        document.getElementById("sheetLeave").style.display = creator ? "none" : "";
        document.getElementById("sheetDelete").style.display = creator ? "" : "none";
        document.getElementById("sheetMask").classList.add("open");
      }
      function closeSheet() { document.getElementById("sheetMask").classList.remove("open"); }
      document.getElementById("sheetCancel").addEventListener("click", closeSheet);
      document.getElementById("sheetMask").addEventListener("click", function (e) {
        if (e.target === this) closeSheet();
      });
      function askConfirm(title, text, okLabel, fn) {
        document.getElementById("confirmTitle").textContent = title;
        document.getElementById("confirmText").textContent = text;
        document.getElementById("confirmOk").textContent = okLabel;
        pendingConfirm = fn;
        document.getElementById("confirmMask").classList.add("open");
      }
      document.getElementById("confirmCancel").addEventListener("click", function () {
        pendingConfirm = null;
        document.getElementById("confirmMask").classList.remove("open");
      });
      document.getElementById("confirmMask").addEventListener("click", function (e) {
        if (e.target === this) { pendingConfirm = null; this.classList.remove("open"); }
      });
      document.getElementById("confirmOk").addEventListener("click", function () {
        document.getElementById("confirmMask").classList.remove("open");
        var fn = pendingConfirm; pendingConfirm = null;
        if (fn) fn();
      });
      function removeGroupLocally(g) {
        pendingGroups = pendingGroups.filter(function (p) { return String(p.group.id) !== String(g.id); });
        pendingMembers = pendingMembers.filter(function (p) { return !sameGroupId(p.groupId, g.id); });
        pendingExpenses = pendingExpenses.filter(function (p) { return !sameGroupId(p.groupId, g.id); });
        S.groups = (S.groups || []).filter(function (x) { return String(x.id) !== String(g.id); });
        if (String(S.group.id) === String(g.id)) {
          var next = S.groups[0];
          S.group = next || { id: null, name: "分帳小幫手", currency: "TWD", purpose: "" };
          S.expenses = []; S.transfers = []; S.balances = []; S.settle = [];
          if (!next) hasSnapshot = false;
        }
        renderHome();
      }
      document.getElementById("sheetPin").addEventListener("click", function () {
        var g = sheetGroup; closeSheet();
        if (!g) return;
        var pinned = !g.pinned;
        // 樂觀更新：立刻改標記與排序，失敗再重新同步還原
        (S.groups || []).forEach(function (x) {
          if (String(x.id) === String(g.id)) x.pinned = pinned;
        });
        if (S.group && String(S.group.id) === String(g.id)) S.group.pinned = pinned;
        g.pinned = pinned;
        if (pinned) {
          S.groups = [g].concat((S.groups || []).filter(function (x) {
            return String(x.id) !== String(g.id);
          }));
        }
        renderHome();
        toast(pinned ? "📌 已置頂「" + g.name + "」" : "已取消置頂「" + g.name + "」");
        sendAction({ type: "pin_group", groupId: g.id, pinned: pinned,
                     currentGroupId: S.group ? S.group.id : null }, {
          onError: function (err, message) {
            toast(message + "（置頂還沒生效，正在重新同步）");
            fetchLatestState(false, { force: true });
          }
        });
      });
      document.getElementById("sheetLeave").addEventListener("click", function () {
        var g = sheetGroup; closeSheet();
        if (!g) return;
        if (isCreator(g)) { toast("建立者不能退出，只能刪除群組"); return; }
        askConfirm("退出「" + g.name + "」？",
          "退出後你將不再是這個群組的成員，也看不到它的帳本。", "退出群組", function () {
            removeGroupLocally(g);
            sendAction({ type: "leave_group", groupId: g.id }, {
              onError: function (err, message) {
                toast(message + "（還沒退出，正在重新同步）");
                fetchLatestState(false, { force: true });
              }
            });
            if (!inTG && !canUseApiTransport()) toast("已退出「" + g.name + "」（預覽模式）");
          });
      });
      document.getElementById("sheetDelete").addEventListener("click", function () {
        var g = sheetGroup; closeSheet();
        if (!g) return;
        if (!isCreator(g)) { toast("只有建立者可以刪除群組"); return; }
        askConfirm("刪除「" + g.name + "」？",
          "整個群組和所有支出紀錄都會被刪除，無法復原。", "刪除群組", function () {
            removeGroupLocally(g);
            sendAction({ type: "delete_group", groupId: g.id }, {
              onError: function (err, message) {
                toast(message + "（還沒刪除，正在重新同步）");
                fetchLatestState(false, { force: true });
              }
            });
            if (!inTG && !canUseApiTransport()) toast("已刪除「" + g.name + "」（預覽模式）");
          });
      });

      /* ================= 子頁面開關 ================= */
      var fabEl = document.getElementById("fab");
      var currentPage = null;
      function openPage(id) {
        if (currentPage) currentPage.classList.remove("open");
        currentPage = document.getElementById(id);
        currentPage.classList.add("open");
        currentPage.scrollTop = 0;
        fabEl.style.display = "none";
      }
      function closePages() {
        if (currentPage) { currentPage.classList.remove("open"); currentPage = null; }
        fabEl.style.display = detailActive ? "" : "none";
      }
      document.querySelectorAll("[data-open]").forEach(function (btn) {
        btn.addEventListener("click", function () { openPage(btn.getAttribute("data-open")); });
      });
      document.querySelectorAll("[data-close]").forEach(function (btn) {
        btn.addEventListener("click", function () {
          // 支出送出中不可離開表單：失敗時輸入要保留在原地修正
          if (typeof savingExpense !== "undefined" && savingExpense &&
              currentPage && currentPage.id === "pageAdd") {
            toast("儲存中，請稍候…");
            return;
          }
          closePages();
        });
      });

      /* ================= 搜尋 ================= */
      var searchbar = document.getElementById("searchbar");
      var searchInput = document.getElementById("searchInput");
      document.getElementById("searchBtn").addEventListener("click", function () {
        var opening = !searchbar.classList.contains("open");
        searchbar.classList.toggle("open", opening);
        if (opening) { searchInput.focus(); }
        else { searchQuery = ""; searchInput.value = ""; renderList(); }
      });
      var searchRaf = 0;
      searchInput.addEventListener("input", function () {
        searchQuery = searchInput.value;
        if (searchRaf) return;
        searchRaf = requestAnimationFrame(function () { searchRaf = 0; renderList(); });
      });

      /* ================= 匯出 CSV ================= */
      document.getElementById("exportBtn").addEventListener("click", function () {
        if (!S.expenses.length) { toast("還沒有支出可以匯出"); return; }
        function cell(v) {
          var s = String(v == null ? "" : v);
          return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
        }
        var rows = [["日期", "說明", "分類", "付款人", "金額", "幣別", "我的分攤", "分攤明細"]];
        S.expenses.slice().sort(function (a, b) { return dateKey(a.date) < dateKey(b.date) ? -1 : 1; })
          .forEach(function (e) {
            var payer = expensePayer(e);
            var pays = expensePayments(e);
            rows.push([dateKey(e.date), e.desc || "", catLabel(e.category),
              pays.length > 1
                ? pays.map(function (pay) { return pay.name + " 出 " + pay.amount; }).join("；")
                : (payer ? payer.name : memberName(e.payer)),
              expenseOriginalAmount(e), expenseCurrency(e), myShareOf(e),
              expenseShares(e).map(function (sh) {
                return sh.member.name + " " + round2(sh.amount);
              }).join("；")]);
          });
        S.transfers.forEach(function (t) {
          rows.push([dateKey(t.date), memberName(t.from) + " 付給 " + memberName(t.to), "轉帳",
            memberName(t.from), t.amount, t.currency || S.group.currency, "", ""]);
        });
        var csv = "﻿" + rows.map(function (r) { return r.map(cell).join(","); }).join("\r\n");
        var blob = new Blob([csv], { type: "text/csv;charset=utf-8" });
        var a = document.createElement("a");
        a.href = URL.createObjectURL(blob);
        a.download = (S.group.name || "分帳") + "-支出.csv";
        document.body.appendChild(a);
        a.click();
        setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 500);
        toast("已匯出 CSV");
      });

      /* ================= 新增支出 ================= */
      var CATEGORIES = ["餐飲", "交通", "住宿", "購物", "娛樂", "其他"];
      var EXPENSE_CURRENCIES = ["TWD", "JPY", "KRW", "USD", "EUR", "THB"];
      var draft = { category: "餐飲", payerId: null, splitIds: [], editingId: null,
        splitMode: "equal", currency: null, shares: {}, lockedShares: {},
        customSplitChanged: false, payments: {}, paymentIds: [],
        retryActionId: null, retryFingerprint: null };
      var savingExpense = false;
      // 後端只接受正式數字 id；本機樂觀成員/群組的 local-xxx id 送出去
      // 會被 400 拒絕（自訂分攤/出錢明細格式不正確、找不到付款人）
      function numericId(v) {
        var n = Number(v);
        return (isFinite(n) && Math.floor(n) === n && n > 0) ? n : null;
      }
      function showExpenseError(msg) {
        var box = document.getElementById("expenseError");
        box.textContent = msg;
        box.classList.add("show");
        toast(msg);
      }
      function clearExpenseError() {
        var box = document.getElementById("expenseError");
        box.textContent = "";
        box.classList.remove("show");
      }
      function setSavingExpense(on) {
        savingExpense = !!on;
        var save = document.getElementById("saveExpense");
        var del = document.getElementById("deleteExpense");
        if (on) {
          save.setAttribute("disabled", "");
          save.textContent = "儲存中…";
          del.setAttribute("disabled", "");
        } else {
          del.removeAttribute("disabled");
          save.textContent = draft.editingId != null ? "更新支出" : "儲存支出";
          updatePerPerson(); // 依分帳模式決定儲存鈕是否可用
        }
      }

      function resetDraft() {
        draft.category = "餐飲";
        draft.editingId = null;
        draft.splitMode = "equal";
        draft.currency = S.group.currency || "TWD";
        draft.shares = {};
        draft.lockedShares = {};
        draft.customSplitChanged = false;
        draft.payerId = S.me ? S.me.id : (S.members[0] && S.members[0].id);
        // 預設先勾自己出錢（單人舊流程：直接打金額就好），
        // 其他人要一起出錢再勾選填金額
        draft.payments = {};
        draft.paymentIds = draft.payerId != null ? [draft.payerId] : [];
        draft.splitIds = S.members.map(function (m) { return m.id; });
        draft.retryActionId = null;
        draft.retryFingerprint = null;
        clearExpenseError();
        document.getElementById("descInput").value = "";
        document.getElementById("amountSym").textContent = sym(draft.currency);
        document.getElementById("addTitle").textContent = "新增支出";
        document.getElementById("saveExpense").textContent = "儲存支出";
        document.getElementById("deleteExpense").style.display = "none";
        renderAddForm();
      }
      function openEditExpense(e) {
        draft.editingId = e.id;
        draft.category = catLabel(e.category);
        if (CATEGORIES.indexOf(draft.category) < 0) draft.category = "其他";
        var payer = expensePayer(e);
        draft.payerId = payer ? payer.id : (S.me ? S.me.id : (S.members[0] && S.members[0].id));
        // 用 payments 預填出錢區塊；舊支出沒有 payments 時
        // expensePayments 會給「付款人一人出全額」，一樣正確預填
        draft.payments = {};
        draft.paymentIds = [];
        expensePayments(e).forEach(function (pay) {
          if (!pay.member) return;
          draft.paymentIds.push(pay.member.id);
          draft.payments[pay.member.id] = pay.amount;
        });
        if (!draft.paymentIds.length && draft.payerId != null) {
          draft.paymentIds = [draft.payerId];
          draft.payments[draft.payerId] = expenseOriginalAmount(e) || "";
        }
        draft.splitIds = expenseSplit(e).map(function (m) { return m.id; });
        draft.currency = expenseCurrency(e);
        draft.splitMode = hasCustomShares(e) ? "custom" : "equal";
        draft.shares = {};
        draft.lockedShares = {};
        draft.customSplitChanged = false;
        if (draft.splitMode === "custom") {
          expenseShares(e).forEach(function (sh) { draft.shares[sh.member.id] = round2(sh.amount); });
          draft.splitIds = Object.keys(draft.shares).map(function (k) {
            var m = findMember(k); return m ? m.id : k;
          });
        }
        draft.retryActionId = null;
        draft.retryFingerprint = null;
        clearExpenseError();
        document.getElementById("descInput").value = e.desc || "";
        document.getElementById("amountSym").textContent = sym(draft.currency);
        document.getElementById("addTitle").textContent = "編輯支出";
        document.getElementById("saveExpense").textContent = "更新支出";
        document.getElementById("deleteExpense").style.display = "";
        renderAddForm();
        openPage("pageAdd");
      }

      function markChipOn(box, btn) {
        var prev = box.querySelector(".chip.on");
        if (prev) prev.classList.remove("on");
        btn.classList.add("on");
      }
      // 有勾選且金額 > 0 的出錢明細（依成員順序）；沒勾或 0 = 沒出錢
      function draftPayments() {
        var out = [];
        S.members.forEach(function (m) {
          if (!isPayerChecked(m.id)) return;
          var amt = round2(parseFloat(draft.payments[m.id]) || 0);
          if (amt > 0) out.push({ memberId: m.id, name: m.name, amount: amt });
        });
        return out;
      }
      function isPayerChecked(id) {
        return (draft.paymentIds || []).some(function (x) { return String(x) === String(id); });
      }
      // 總金額自動 = 出錢總和，不再另外打總額
      function draftAmount() {
        return round2(draftPayments().reduce(function (acc, pay) { return acc + pay.amount; }, 0));
      }
      function syncTotalDisplay() {
        var total = draftAmount();
        document.getElementById("amountTotal").textContent = fmt(total);
        document.getElementById("amountSym").textContent =
          sym(draft.currency || S.group.currency || "TWD");
        var top = topPayerOf(draftPayments());
        if (top) draft.payerId = top.memberId;
      }
      // 出錢金額變動：總額跟著變，自訂分攤的未鎖定者重新平分剩下金額
      function onPaymentsChanged() {
        if (draft.splitMode === "custom") {
          redistributeCustomShares();
          syncCustomShareInputs();
        }
        updatePerPerson();
      }
      function isChecked(id) {
        return draft.splitIds.some(function (x) { return String(x) === String(id); });
      }
      function allocatedTotal() {
        // 只算有打勾參與的人；取消勾選的金額歸 0，不計入分配
        return round2(draft.splitIds.reduce(function (acc, id) {
          return acc + (parseFloat(draft.shares[id]) || 0);
        }, 0));
      }
      // 自訂金額：即時顯示已分配 / 總額 / 還差多少，總和等於總額才能送出
      function updateAllocSummary() {
        var total = round2(draftAmount());
        var allocated = allocatedTotal();
        var diff = round2(total - allocated);
        var cur = draft.currency || S.group.currency;
        var box = document.getElementById("allocSummary");
        var ok = total > 0 && draft.splitIds.length > 0 && allocated > 0 && Math.abs(diff) <= 0.005;
        box.classList.toggle("ok", ok);
        if (!draft.splitIds.length) {
          box.textContent = "先勾選要參與分攤的人，再填每人分攤多少。";
        } else if (!total) {
          box.textContent = "先在上方填誰出錢多少（總額自動加總），再填每人分攤多少。已分配 " + money(allocated, cur);
        } else if (ok) {
          box.textContent = "✓ 已全部分配：" + money(allocated, cur) + " / 總額 " + money(total, cur);
        } else if (diff > 0) {
          box.textContent = "已分配 " + money(allocated, cur) + " / 總額 " + money(total, cur) +
            "，還差 " + money(diff, cur) + " 未分配";
        } else {
          box.textContent = "已分配 " + money(allocated, cur) + " / 總額 " + money(total, cur) +
            "，超出 " + money(-diff, cur);
        }
        var save = document.getElementById("saveExpense");
        if (draft.splitMode === "custom" || savingExpense) save.setAttribute("disabled", "");
        if (ok && !savingExpense) save.removeAttribute("disabled");
        return ok;
      }
      /* 自訂金額自動分配：手動輸入過的人視為鎖定，不被自動改；
         剩下金額（總額 − 鎖定者合計）即時平分給其他有打勾、
         未鎖定的人，尾差（分）加到第一位未鎖定者，總和等於總額。
         例：總額 1000、自己手動輸入 150，其餘兩位打勾者自動變 425/425。 */
      function redistributeCustomShares() {
        // 依畫面成員順序，尾差加到畫面上第一位未鎖定者
        var checkedIds = S.members.filter(function (m) { return isChecked(m.id); })
          .map(function (m) { return m.id; });
        draft.splitIds.forEach(function (id) {
          if (!checkedIds.some(function (x) { return String(x) === String(id); }) && findMember(id)) {
            checkedIds.push(id);
          }
        });
        var lockedIds = checkedIds.filter(function (id) { return draft.lockedShares[id]; });
        var unlockedIds = checkedIds.filter(function (id) { return !draft.lockedShares[id]; });
        if (!unlockedIds.length) return;
        var totalCents = Math.round(round2(draftAmount()) * 100);
        var lockedCents = lockedIds.reduce(function (acc, id) {
          return acc + Math.round((parseFloat(draft.shares[id]) || 0) * 100);
        }, 0);
        var remainCents = totalCents - lockedCents;
        if (remainCents <= 0) {
          // 鎖定金額已達/超出總額：未鎖定者歸 0，摘要會顯示超出多少
          unlockedIds.forEach(function (id) { draft.shares[id] = 0; });
          return;
        }
        var baseCents = Math.floor(remainCents / unlockedIds.length);
        var restCents = remainCents - baseCents * unlockedIds.length;
        unlockedIds.forEach(function (id, i) {
          draft.shares[id] = (baseCents + (i === 0 ? restCents : 0)) / 100;
        });
      }
      // 把 draft.shares 同步回金額框（不重建 DOM、不動正在輸入的那格）
      function syncCustomShareInputs(exceptId) {
        document.querySelectorAll("#customSplitList [data-share]").forEach(function (input) {
          var id = input.getAttribute("data-share");
          if (exceptId != null && String(id) === String(exceptId)) return;
          if (!isChecked(id)) { input.value = "0"; return; }
          var v = draft.shares[id];
          input.value = v == null || v === "" ? "" : v;
        });
      }
      function fillEqualShares() {
        var total = round2(draftAmount());
        // 平均填入只填有打勾的人，沒勾的不參與、不填金額；
        // 同時清除所有手動鎖定，全部重新平分
        var ids = draft.splitIds.filter(function (id) { return !!findMember(id); });
        draft.shares = {};
        draft.lockedShares = {};
        if (total > 0 && ids.length) {
          var base = Math.floor(total / ids.length * 100) / 100;
          var rest = round2(total - base * ids.length);
          ids.forEach(function (id, i) {
            draft.shares[id] = round2(base + (i === 0 ? rest : 0));
          });
        }
      }
      function setSplitMode(mode) {
        if (mode === draft.splitMode) { renderAddForm(); return; }
        if (mode === "custom") {
          // 勾選名單沿用均分模式勾的人；還沒填金額就先平均填入方便改
          var anyShare = draft.splitIds.some(function (id) {
            return (parseFloat(draft.shares[id]) || 0) > 0;
          });
          if (!anyShare) fillEqualShares();
          // 在均分模式改過勾選名單：回到自訂時依鎖定狀態重新平分未鎖定者
          else if (draft.customSplitChanged) redistributeCustomShares();
          draft.customSplitChanged = false;
        }
        // 切回均分同樣沿用勾選名單，不用金額反推
        draft.splitMode = mode;
        renderAddForm();
      }
      // 只更新金額文字，不重建表單 DOM（打字/勾選時不卡）
      function updatePerPerson() {
        syncTotalDisplay();
        var amount = draftAmount();
        var cur = draft.currency || S.group.currency;
        if (draft.splitMode === "custom") {
          document.getElementById("perPerson").textContent =
            amount ? "自訂金額分帳，總額 " + money(amount, cur) : "";
          updateAllocSummary();
          return;
        }
        if (!savingExpense) document.getElementById("saveExpense").removeAttribute("disabled");
        var n = draft.splitIds.length;
        var per = n && amount ? amount / n : 0;
        document.getElementById("perPerson").textContent =
          per ? n + " 人分，每人約 " + money(per, cur) : "";
        document.querySelectorAll("#splitList .member-row").forEach(function (row) {
          var on = draft.splitIds.some(function (id) { return String(id) === row.getAttribute("data-split"); });
          row.querySelector(".amt").textContent = on && per ? money(per, cur) : "";
        });
      }
      function renderAddForm() {
        if (!draft.currency) draft.currency = S.group.currency || "TWD";
        document.getElementById("amountSym").textContent = sym(draft.currency);

        var curBox = document.getElementById("expenseCurrencyChips");
        var curList = EXPENSE_CURRENCIES.slice();
        if (curList.indexOf(draft.currency) < 0) curList.push(draft.currency);
        curBox.innerHTML = curList.map(function (c) {
          return '<button type="button" class="chip' + (draft.currency === c ? " on" : "") +
            '" data-exp-cur="' + c + '">' + esc(curLabel(c)) + "</button>";
        }).join("");
        curBox.querySelectorAll("[data-exp-cur]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            draft.currency = btn.getAttribute("data-exp-cur");
            document.getElementById("amountSym").textContent = sym(draft.currency);
            document.querySelectorAll("#pageAdd .sym-sm").forEach(function (el) {
              el.textContent = sym(draft.currency);
            });
            markChipOn(curBox, btn);
            updatePerPerson();
          });
        });

        var catBox = document.getElementById("categoryChips");
        catBox.innerHTML = CATEGORIES.map(function (c) {
          return '<button type="button" class="chip' + (draft.category === c ? " on" : "") +
            '" data-cat="' + c + '">' + catIcon(c) + " " + c + "</button>";
        }).join("");
        catBox.querySelectorAll("[data-cat]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            draft.category = btn.getAttribute("data-cat");
            markChipOn(catBox, btn);
          });
        });

        var paymentBox = document.getElementById("paymentList");
        paymentBox.innerHTML = S.members.length ? S.members.map(function (m) {
          var on = isPayerChecked(m.id);
          var v = draft.payments[m.id];
          return '<div class="member-row pay-row' + (on ? "" : " off") + '" data-pay-row="' + esc(m.id) + '">' +
            '<button type="button" class="check square' + (on ? " on" : "") + '" data-pay-check="' + esc(m.id) +
            '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="勾選 ' + esc(m.name) + ' 出錢">' +
            (on ? "✓" : "") + "</button>" +
            avatarHtml(m.name, true) +
            '<span class="name">' + esc(m.name) + (S.me && String(m.id) === String(S.me.id) ? "（我）" : "") + "</span>" +
            '<span class="share-input-wrap"><span class="sym-sm">' + esc(sym(draft.currency)) + "</span>" +
            '<input class="share-input" type="text" inputmode="decimal" placeholder="0" autocomplete="off" ' +
            'aria-label="' + esc(m.name) + '出錢金額" data-payment="' + esc(m.id) + '" value="' +
            (on ? (v == null || v === "" ? "" : esc(v)) : "0") + '"' + (on ? "" : " disabled") + '></span></div>';
        }).join("") : '<p class="hint">還沒有成員，先到「邀請成員」加入成員再記帳。</p>';
        paymentBox.querySelectorAll("[data-pay-check]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-pay-check");
            var m = S.members.filter(function (x) { return String(x.id) === id; })[0];
            var realId = m ? m.id : id;
            var row = btn.closest("[data-pay-row]");
            var input = row ? row.querySelector("[data-payment]") : null;
            var idx = draft.paymentIds.findIndex(function (x) { return String(x) === String(realId); });
            if (idx >= 0) {
              // 取消勾選 = 沒出錢：金額歸 0、金額框禁用，總額自動扣掉
              draft.paymentIds.splice(idx, 1);
              draft.payments[realId] = 0;
              btn.classList.remove("on"); btn.textContent = "";
              btn.setAttribute("aria-pressed", "false");
              if (row) row.classList.add("off");
              if (input) { input.value = "0"; input.disabled = true; }
            } else {
              draft.paymentIds.push(realId);
              if (!(parseFloat(draft.payments[realId]) > 0)) draft.payments[realId] = "";
              btn.classList.add("on"); btn.textContent = "✓";
              btn.setAttribute("aria-pressed", "true");
              if (row) row.classList.remove("off");
              if (input) {
                input.disabled = false;
                input.value = draft.payments[realId] === "" ? "" : draft.payments[realId];
                input.focus(); input.select();
              }
            }
            onPaymentsChanged();
          });
        });
        paymentBox.querySelectorAll("[data-payment]").forEach(function (input) {
          input.addEventListener("input", function () {
            if (input.disabled) return;
            var id = input.getAttribute("data-payment");
            draft.payments[id] = input.value;
            onPaymentsChanged();
          });
        });

        document.querySelectorAll("#splitModeToggle [data-mode]").forEach(function (btn) {
          btn.classList.toggle("on", btn.getAttribute("data-mode") === draft.splitMode);
        });
        document.getElementById("equalSplitBox").style.display =
          draft.splitMode === "custom" ? "none" : "";
        document.getElementById("customSplitBox").style.display =
          draft.splitMode === "custom" ? "" : "none";

        var splitBox = document.getElementById("splitList");
        splitBox.innerHTML = S.members.map(function (m) {
          var on = isChecked(m.id);
          return '<button type="button" class="member-row" data-split="' + esc(m.id) +
            '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="勾選 ' + esc(m.name) + ' 參與分攤">' +
            '<span class="check square' + (on ? " on" : "") + '">' + (on ? "✓" : "") + "</span>" +
            avatarHtml(m.name, true) +
            '<span class="name">' + esc(m.name) + (S.me && String(m.id) === String(S.me.id) ? "（我）" : "") + "</span>" +
            '<span class="amt"></span></button>';
        }).join("");
        splitBox.querySelectorAll("[data-split]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-split");
            var m = S.members.filter(function (x) { return String(x.id) === id; })[0];
            var realId = m ? m.id : id;
            var idx = draft.splitIds.findIndex(function (x) { return String(x) === String(realId); });
            var check = btn.querySelector(".check");
            if (idx >= 0) { draft.splitIds.splice(idx, 1); delete draft.lockedShares[realId]; check.classList.remove("on"); check.textContent = ""; btn.setAttribute("aria-pressed", "false"); }
            else { draft.splitIds.push(realId); check.classList.add("on"); check.textContent = "✓"; btn.setAttribute("aria-pressed", "true"); }
            draft.customSplitChanged = true;
            updatePerPerson();
          });
        });

        var customBox = document.getElementById("customSplitList");
        customBox.innerHTML = S.members.map(function (m) {
          var on = isChecked(m.id);
          var v = draft.shares[m.id];
          return '<div class="member-row custom-row' + (on ? "" : " off") + '" data-custom-row="' + esc(m.id) + '">' +
            '<button type="button" class="check square' + (on ? " on" : "") + '" data-check="' + esc(m.id) +
            '" aria-pressed="' + (on ? "true" : "false") + '" aria-label="勾選 ' + esc(m.name) + ' 參與分攤">' +
            (on ? "✓" : "") + "</button>" +
            avatarHtml(m.name, true) +
            '<span class="name">' + esc(m.name) + (S.me && String(m.id) === String(S.me.id) ? "（我）" : "") + "</span>" +
            '<span class="share-input-wrap"><span class="sym-sm">' + esc(sym(draft.currency)) + "</span>" +
            '<input class="share-input" type="text" inputmode="decimal" placeholder="0" autocomplete="off" ' +
            'aria-label="' + esc(m.name) + '分攤金額" data-share="' + esc(m.id) + '" value="' +
            (on ? (v == null || v === "" ? "" : esc(v)) : "0") + '"' + (on ? "" : " disabled") + '></span></div>';
        }).join("");
        customBox.querySelectorAll("[data-check]").forEach(function (btn) {
          btn.addEventListener("click", function () {
            var id = btn.getAttribute("data-check");
            var m = S.members.filter(function (x) { return String(x.id) === id; })[0];
            var realId = m ? m.id : id;
            var row = btn.closest("[data-custom-row]");
            var input = row ? row.querySelector("[data-share]") : null;
            var idx = draft.splitIds.findIndex(function (x) { return String(x) === String(realId); });
            if (idx >= 0) {
              // 取消勾選：不參與分攤，金額歸 0、金額框禁用、解除鎖定，
              // 剩下金額重新平分給其他未鎖定的打勾者
              draft.splitIds.splice(idx, 1);
              draft.shares[realId] = 0;
              delete draft.lockedShares[realId];
              btn.classList.remove("on"); btn.textContent = "";
              btn.setAttribute("aria-pressed", "false");
              if (row) row.classList.add("off");
              if (input) { input.value = "0"; input.disabled = true; }
              redistributeCustomShares();
              syncCustomShareInputs();
            } else {
              // 重新勾選：以未鎖定身分加入，立刻參與剩下金額的平分
              draft.splitIds.push(realId);
              delete draft.lockedShares[realId];
              btn.classList.add("on"); btn.textContent = "✓";
              btn.setAttribute("aria-pressed", "true");
              if (row) row.classList.remove("off");
              if (input) input.disabled = false;
              redistributeCustomShares();
              syncCustomShareInputs();
              if (input) { input.focus(); input.select(); }
            }
            updateAllocSummary();
          });
        });
        customBox.querySelectorAll("[data-share]").forEach(function (input) {
          input.addEventListener("input", function () {
            if (input.disabled) return;
            // 手動輸入即鎖定此人；剩下金額即時平分給其他未鎖定的打勾者
            var id = input.getAttribute("data-share");
            draft.shares[id] = input.value;
            draft.lockedShares[id] = true;
            redistributeCustomShares();
            syncCustomShareInputs(id);
            updateAllocSummary();
          });
        });
        updatePerPerson();
      }
      document.querySelectorAll("#splitModeToggle [data-mode]").forEach(function (btn) {
        btn.addEventListener("click", function () { setSplitMode(btn.getAttribute("data-mode")); });
      });
      document.getElementById("fillEqualBtn").addEventListener("click", function () {
        if (!draft.splitIds.length) { toast("先勾選要參與分攤的人"); return; }
        fillEqualShares();
        renderAddForm();
      });
      function focusFirstPaymentInput() {
        var input = document.querySelector("#paymentList [data-payment]:not([disabled])") ||
          document.querySelector("#paymentList [data-payment]");
        if (input && !input.disabled) { input.focus(); input.select(); }
      }
      document.getElementById("fab").addEventListener("click", function () {
        resetDraft();
        openPage("pageAdd");
        requestAnimationFrame(focusFirstPaymentInput);
      });

      /* 儲存支出：先驗證 payload 再樂觀新增，表單等後端回應才關閉。
         後端拒絕（400）或連線失敗時移除樂觀列、顯示後端錯誤訊息、
         表單輸入原地保留修正，不假裝成功、不產生假重複列。 */
      function attemptSaveExpense(recovered) {
        if (savingExpense) return;
        clearExpenseError();
        // 總金額 = 出錢總和；payments 只帶有勾選且金額 > 0 的人
        var payments = draftPayments();
        var amount = draftAmount();
        if (!payments.length || amount <= 0) {
          toast("先勾選誰先付錢，並填出錢金額");
          focusFirstPaymentInput();
          return;
        }
        var cur = draft.currency || S.group.currency || "TWD";
        var shares = null, splitIds = draft.splitIds.slice();
        if (draft.splitMode === "custom") {
          if (!draft.splitIds.length) { toast("先勾選要參與分攤的人"); return; }
          shares = {};
          draft.splitIds.forEach(function (id) {
            var v = round2(parseFloat(draft.shares[id]) || 0);
            if (v > 0) shares[id] = v;
          });
          splitIds = Object.keys(shares).map(function (k) {
            var m = findMember(k); return m ? m.id : k;
          });
          var allocated = round2(Object.keys(shares).reduce(function (acc, k) { return acc + shares[k]; }, 0));
          var diff = round2(amount - allocated);
          if (!splitIds.length) { toast("請填有勾選的人的分攤金額"); return; }
          if (Math.abs(diff) > 0.005) {
            toast(diff > 0 ? "還差 " + money(diff, cur) + " 未分配" : "超出總額 " + money(-diff, cur));
            updateAllocSummary();
            return;
          }
        } else if (!splitIds.length) { toast("至少勾選一位分帳對象"); return; }
        var desc = document.getElementById("descInput").value.trim() || draft.category;
        // payerId 相容舊欄位：帶出錢最多的人
        var topPay = topPayerOf(payments);
        var payer = topPay
          ? S.members.filter(function (m) { return String(m.id) === String(topPay.memberId); })[0]
          : null;
        if (payer) draft.payerId = payer.id;

        /* payload 正規化與驗證（送出前擋下後端會 400 的格式）：
           groupId/payerId/payments.memberId/splitWith/shares key 全轉正式
           數字 id；payments 總和 = amount、shares 總和 = amount 且只帶 >0、
           custom 時 splitWith 與 shares 成員一致。 */
        var groupId = numericId(S.group && S.group.id);
        var localNames = [];
        function checkedId(id) {
          var n = numericId(id);
          if (n == null) {
            var m = findMember(id);
            if (!m) {
              // 舊 local id 已不在成員列表：用待確認成員紀錄的姓名找正式成員
              var pend = pendingMembers.filter(function (p) {
                return String(p.id) === String(id);
              })[0];
              if (pend) m = S.members.filter(function (x) { return x.name === pend.name; })[0];
              if (m) n = numericId(m.id);
            }
            if (n == null) {
              var name = m ? m.name : String(id);
              if (localNames.indexOf(name) < 0) localNames.push(name);
            }
          }
          return n;
        }
        var payerId = checkedId(payer ? payer.id : draft.payerId);
        var normPayments = payments.map(function (pay) {
          return { memberId: checkedId(pay.memberId), name: pay.name, amount: round2(pay.amount) };
        });
        var normSplitIds = [];
        splitIds.forEach(function (id) {
          var n = checkedId(id);
          if (n != null && normSplitIds.indexOf(n) < 0) normSplitIds.push(n);
        });
        var normShares = null;
        if (shares) {
          normShares = {};
          Object.keys(shares).forEach(function (k) {
            var n = checkedId(k);
            if (n != null && shares[k] > 0) normShares[n] = round2(shares[k]);
          });
          // custom：splitWith 以 shares 成員為準，兩邊一致
          normSplitIds = Object.keys(normShares).map(function (k) { return Number(k); });
        }
        if (groupId == null || payerId == null || localNames.length ||
            normPayments.some(function (pay) { return pay.memberId == null; })) {
          /* 本機樂觀群組/成員還沒拿到正式 id：直接送 local-xxx 後端必 400。
             先強制同步一次；成員仍是本機 id 就重送 add_member 再同步，
             draft 的 id 會被 mergePendingMembers 換成正式 id 後自動重試。
             仍不行就停在表單顯示原因，不新增假列。 */
          if (!recovered && canUseApiTransport()) {
            setSavingExpense(true);
            toast("成員/群組同步中…");
            fetchLatestState(false, { force: true }).then(function () {
              var gid = numericId(S.group && S.group.id);
              var stillLocal = S.members.filter(function (m) {
                return numericId(m.id) == null && localNames.indexOf(m.name) >= 0;
              });
              var chain = Promise.resolve();
              if (gid != null) {
                stillLocal.forEach(function (m) {
                  chain = chain.then(function () {
                    return sendAction({ type: "add_member", groupId: gid, name: m.name },
                      { quiet: true, onError: function () {} });
                  });
                });
              }
              return chain.then(function () {
                return fetchLatestState(false, { force: true });
              });
            }).then(function () {
              setSavingExpense(false);
              attemptSaveExpense(true);
            });
            return;
          }
          showExpenseError(groupId == null
            ? "群組還在建立同步中，這筆還沒儲存。請稍候再按一次儲存，或回首頁重新進入群組。"
            : "成員「" + localNames.join("、") + "」還沒同步完成，這筆還沒儲存。請稍候再按一次儲存。");
          return;
        }
        var payTotal = round2(normPayments.reduce(function (acc, pay) { return acc + pay.amount; }, 0));
        if (Math.abs(payTotal - amount) > 0.005) {
          showExpenseError("出錢總和 " + money(payTotal, cur) + " 與總額 " + money(amount, cur) + " 不符，請調整。");
          return;
        }
        if (normShares) {
          var shareTotal = round2(Object.keys(normShares).reduce(function (acc, k) {
            return acc + normShares[k];
          }, 0));
          if (!Object.keys(normShares).length || Math.abs(shareTotal - amount) > 0.005) {
            showExpenseError("自訂分攤總和 " + money(shareTotal, cur) + " 與總額 " + money(amount, cur) + " 不符，請調整。");
            return;
          }
        }
        if (!normSplitIds.length) { toast("至少勾選一位分帳對象"); return; }
        splitIds = normSplitIds;
        shares = normShares;
        payments = normPayments;

        var meId = S.me ? numericId(S.me.id) : null;
        var meIn = meId != null && splitIds.indexOf(meId) >= 0;
        var myShare = shares
          ? (meId != null && shares[meId] != null ? shares[meId] : 0)
          : (meIn ? round2(amount / splitIds.length) : 0);
        var fields = {
          desc: desc, amount: amount, currency: cur,
          category: draft.category, payer: payerId,
          payerId: payerId, splitWith: splitIds.slice(),
          splitMode: draft.splitMode, shares: shares,
          payments: payments.map(function (pay) {
            return { memberId: pay.memberId, amount: pay.amount };
          })
        };
        var isEdit = draft.editingId != null;
        var editingId = isEdit ? numericId(draft.editingId) : null;
        if (isEdit && editingId == null) {
          showExpenseError("這筆支出還沒同步完成，無法編輯。請重新整理後再試。");
          return;
        }
        /* 同一筆重試沿用同一 actionId（後端冪等去重）：連線失敗不確定
           後端是否已記錄時，重按儲存不會變兩筆；內容改過或後端明確
           拒絕（4xx）就換新 actionId。 */
        var fingerprint = JSON.stringify([isEdit ? "edit_expense" : "add_expense",
          groupId, editingId, fields]);
        var actionId = (draft.retryActionId && draft.retryFingerprint === fingerprint)
          ? draft.retryActionId : genActionId();
        var local = {
          desc: desc, payer: payer ? payer.name : "", payerId: payerId,
          amount: amount, originalAmount: amount, currency: cur, category: draft.category,
          splitWith: splitIds.slice(), myShare: myShare, actionId: actionId,
          payments: payments.map(function (pay) {
            return { memberId: pay.memberId, name: pay.name, amount: pay.amount };
          })
        };
        if (shares) local.shares = shares;

        var old = null, oldIdx = -1;
        if (isEdit) {
          oldIdx = S.expenses.findIndex(function (x) { return String(x.id) === String(editingId); });
          old = oldIdx >= 0 ? S.expenses[oldIdx] : null;
          if (old) applyExpenseEffect(old, -1);
          local.id = editingId;
          local.date = old ? old.date : new Date().toISOString().slice(0, 10);
          if (oldIdx >= 0) S.expenses[oldIdx] = local; else S.expenses.unshift(local);
        } else {
          local.id = uid();
          local.date = new Date().toISOString().slice(0, 10);
          rememberPendingExpense(local, groupId, actionId);
          // 同一 actionId 的舊樂觀列先移除，畫面只留一筆
          S.expenses = S.expenses.filter(function (e) { return e.actionId !== actionId; });
          S.expenses.unshift(local);
        }
        applyExpenseEffect(local, 1);
        renderHeader(); renderList();
        setSavingExpense(true);
        var action = Object.assign(
          { type: isEdit ? "edit_expense" : "add_expense", groupId: groupId, actionId: actionId },
          isEdit ? { expenseId: editingId } : {}, fields);
        sendAction(action, {
          onSuccess: function () {
            draft.retryActionId = null;
            draft.retryFingerprint = null;
            setSavingExpense(false);
            clearExpenseError();
            closePages();
            if (!inTG && !canUseApiTransport()) {
              toast(isEdit ? "已更新支出（預覽模式）" : "已加入列表（預覽模式）");
            }
          },
          onError: function (err, message) {
            // 回滾樂觀列：移除假列、結餘扣回，表單保留輸入原地修正
            removePendingExpense(actionId, local.id);
            var idx = S.expenses.findIndex(function (x) { return x === local; });
            if (idx >= 0) {
              applyExpenseEffect(local, -1);
              if (isEdit && old) {
                S.expenses[idx] = old;
                applyExpenseEffect(old, 1);
              } else {
                S.expenses.splice(idx, 1);
              }
            }
            renderHeader(); renderList();
            if (err && err.status >= 400 && err.status < 500) {
              // 後端明確拒絕、確定沒記錄：下次修正後用新 actionId
              draft.retryActionId = null;
              draft.retryFingerprint = null;
            } else {
              // 連線失敗不確定是否已記錄：同內容重試沿用 actionId 去重
              draft.retryActionId = actionId;
              draft.retryFingerprint = fingerprint;
            }
            setSavingExpense(false);
            showExpenseError(message + "（這筆還沒儲存，輸入已保留，修正後再按儲存）");
          }
        });
      }
      document.getElementById("saveExpense").addEventListener("click", function () {
        attemptSaveExpense(false);
      });
      document.getElementById("deleteExpense").addEventListener("click", function () {
        if (draft.editingId == null || savingExpense) return;
        var id = draft.editingId;
        askConfirm("刪除這筆支出？", "刪除後結餘會重新計算，無法復原。", "刪除支出", function () {
          if (savingExpense) return;
          var idx = S.expenses.findIndex(function (x) { return String(x.id) === String(id); });
          var removed = idx >= 0 ? S.expenses[idx] : null;
          if (removed) {
            applyExpenseEffect(removed, -1);
            S.expenses.splice(idx, 1);
          }
          renderHeader(); renderList();
          setSavingExpense(true);
          sendAction({ type: "delete_expense", groupId: numericId(S.group.id) || S.group.id, expenseId: id }, {
            onSuccess: function () {
              setSavingExpense(false);
              closePages();
              if (!inTG && !canUseApiTransport()) toast("已刪除支出（預覽模式）");
            },
            onError: function (err, message) {
              if (removed && !S.expenses.some(function (x) { return x === removed; })) {
                S.expenses.splice(Math.min(idx, S.expenses.length), 0, removed);
                applyExpenseEffect(removed, 1);
              }
              renderHeader(); renderList();
              setSavingExpense(false);
              showExpenseError(message + "（這筆支出還沒刪除）");
            }
          });
        });
      });

      /* ================= 結算 ================= */
      function sortedCurrencies(keys) {
        return keys.slice().sort(function (a, b) {
          if (a === "TWD") return -1;
          if (b === "TWD") return 1;
          if (a === S.group.currency) return -1;
          if (b === S.group.currency) return 1;
          return a < b ? -1 : 1;
        });
      }
      function renderSettle() {
        var by = S.balancesByCurrency;
        if (!by || !Object.keys(by).length) {
          by = {};
          by[S.group.currency || "TWD"] = S.balances || [];
        }
        var curs = sortedCurrencies(Object.keys(by)).filter(function (cur) {
          return Object.keys(by).length === 1 ||
            by[cur].some(function (b) { return Math.abs(Number(b.amount) || 0) > 0.005; });
        });
        if (!curs.length) curs = [S.group.currency || "TWD"];
        var multi = curs.length > 1;

        var box = document.getElementById("balanceList");
        var anyBalance = curs.some(function (cur) { return (by[cur] || []).length; });
        if (!anyBalance) {
          box.innerHTML = '<div class="empty"><span class="big">🎉</span>目前沒有結餘資料</div>';
        } else {
          box.innerHTML = curs.map(function (cur) {
            var head = multi ? '<div class="cur-head">' + esc(curLabel(cur)) + "</div>" : "";
            return head + (by[cur] || []).map(function (b) {
              var amt = Number(b.amount) || 0;
              var cls = amt > 0.005 ? "pos" : (amt < -0.005 ? "neg" : "");
              var tag = amt > 0.005 ? "應收" : (amt < -0.005 ? "應付" : "已結清");
              var shown = (amt > 0.005 ? "+" : "") + money(amt, cur) + (multi ? " " + cur : "");
              return '<div class="balance-row">' + avatarHtml(b.name, true) +
                '<span class="name">' + esc(b.name) + '<span class="tag">' + tag + "</span></span>" +
                '<span class="amt ' + cls + '">' + esc(shown) + "</span></div>";
            }).join("");
          }).join("");
        }

        if (!S.settleByCurrency) S.settleByCurrency = {};
        curs.forEach(function (cur) {
          if (!S.settleByCurrency[cur]) S.settleByCurrency[cur] = deriveSettle(by[cur] || []);
        });
        var sBox = document.getElementById("settleList");
        var anySettle = curs.some(function (cur) { return S.settleByCurrency[cur].length; });
        if (!anySettle) {
          sBox.innerHTML = '<div class="empty"><span class="big">🎉</span>全部結清了，不用再轉帳</div>';
        } else {
          sBox.innerHTML = curs.map(function (cur) {
            if (!S.settleByCurrency[cur].length) return "";
            var head = multi ? '<div class="cur-head">' + esc(curLabel(cur)) + "</div>" : "";
            return head + S.settleByCurrency[cur].map(function (st, i) {
              return '<div class="settle-row"><span class="who"><b>' + esc(memberName(st.from)) +
                "</b> → <b>" + esc(memberName(st.to)) + "</b><br>" +
                esc(money(st.amount, cur)) + " " + esc(cur) + "</span>" +
                '<button type="button" class="pay-btn" data-settle-cur="' + esc(cur) +
                '" data-settle="' + i + '">標記已付</button></div>';
            }).join("");
          }).join("");
          sBox.querySelectorAll("[data-settle]").forEach(function (btn) {
            btn.addEventListener("click", function () {
              var cur = btn.getAttribute("data-settle-cur");
              var st = S.settleByCurrency[cur][Number(btn.getAttribute("data-settle"))];
              if (!st) return;
              S.transfers.unshift({
                date: new Date().toISOString().slice(0, 10), currency: cur,
                from: memberName(st.from), to: memberName(st.to), amount: st.amount
              });
              (S.balancesByCurrency[cur] || []).forEach(function (b) {
                if (b.name === memberName(st.from)) b.amount = round2(b.amount + Number(st.amount));
                if (b.name === memberName(st.to)) b.amount = round2(b.amount - Number(st.amount));
              });
              S.settleByCurrency[cur] = deriveSettle(S.balancesByCurrency[cur] || []);
              syncLegacyBalances();
              renderList(); renderSettle();
              sendAction({ type: "settle", groupId: S.group.id, from: st.from, to: st.to, amount: st.amount, currency: cur }, {
                onError: function (err, message) {
                  toast(message + "（還沒標記，正在重新同步）");
                  fetchLatestState(false, { force: true });
                }
              });
              if (!inTG && !canUseApiTransport()) toast("已標記為已付（預覽模式）");
            });
          });
        }
      }

      /* ================= 統計 ================= */
      var PIE_COLORS = ["#20b24b", "#f59e0b", "#ec4899", "#3b82f6", "#8b5cf6", "#14b8a6", "#f97316", "#06b6d4", "#84cc16", "#ef4b41"];
      function pieSvg(items, total) {
        var cx = 100, cy = 100, r = 92;
        if (items.length === 1) {
          return '<svg viewBox="0 0 200 200" role="img" aria-label="個人花費圓餅圖"><circle cx="100" cy="100" r="92" fill="' + items[0].color + '"/></svg>';
        }
        var angle = -Math.PI / 2, paths = "";
        items.forEach(function (it) {
          var sweep = it.value / total * Math.PI * 2;
          var x1 = cx + r * Math.cos(angle), y1 = cy + r * Math.sin(angle);
          angle += sweep;
          var x2 = cx + r * Math.cos(angle), y2 = cy + r * Math.sin(angle);
          var large = sweep > Math.PI ? 1 : 0;
          paths += '<path d="M' + cx + " " + cy + " L" + x1.toFixed(2) + " " + y1.toFixed(2) +
            " A" + r + " " + r + " 0 " + large + " 1 " + x2.toFixed(2) + " " + y2.toFixed(2) +
            ' Z" fill="' + it.color + '" stroke="var(--bg)" stroke-width="2"/>';
        });
        return '<svg viewBox="0 0 200 200" role="img" aria-label="個人花費圓餅圖">' + paths + "</svg>";
      }
      /* 月份分析：預設本月（Asia/Taipei），可切上/下月或看全部。
         後端 statsByMonth 是全量彙總（支出清單只給最近20筆，不能前端自己算）；
         無 statsByMonth（預覽/舊後端）才用本機支出依日期計算。 */
      function taipeiMonthKey() {
        var t = new Date(Date.now() + 8 * 3600 * 1000);
        return t.getUTCFullYear() + "-" + String(t.getUTCMonth() + 1).padStart(2, "0");
      }
      function shiftMonthKey(key, delta) {
        var y = Number(key.slice(0, 4)), m = Number(key.slice(5, 7)) - 1 + delta;
        y += Math.floor(m / 12); m = ((m % 12) + 12) % 12;
        return y + "-" + String(m + 1).padStart(2, "0");
      }
      function monthKeyLabel(key) {
        return key.slice(0, 4) + "年" + Number(key.slice(5, 7)) + "月";
      }
      var statMonth = taipeiMonthKey();
      var statShowAll = false;
      function statsBucketInto(byCur, cur) {
        if (!byCur[cur]) {
          byCur[cur] = { total: 0, count: 0, myShare: 0, cats: {}, shareBy: {}, paidBy: {} };
          S.members.forEach(function (m) {
            byCur[cur].shareBy[m.name] = 0;
            byCur[cur].paidBy[m.name] = 0;
          });
        }
        return byCur[cur];
      }
      function mergeMonthBucket(byCur, src) {
        Object.keys(src || {}).forEach(function (cur) {
          var b = statsBucketInto(byCur, cur), s = src[cur] || {};
          b.total = round2(b.total + (Number(s.total) || 0));
          b.count += Number(s.count) || 0;
          b.myShare = round2(b.myShare + (Number(s.myShare) || 0));
          ["cats", "paidBy", "shareBy"].forEach(function (field) {
            Object.keys(s[field] || {}).forEach(function (k) {
              var key = field === "cats" ? catLabel(k) : k;
              b[field][key] = round2((b[field][key] || 0) + (Number(s[field][k]) || 0));
            });
          });
        });
      }
      // 回傳指定月份（key=null 為全部）的 byCur；幣別分開、原始金額不換算
      function statsForMonth(key) {
        var byCur = {};
        if (S.statsByMonth) {
          if (key) mergeMonthBucket(byCur, S.statsByMonth[key]);
          else Object.keys(S.statsByMonth).forEach(function (mk) {
            mergeMonthBucket(byCur, S.statsByMonth[mk]);
          });
        } else {
          S.expenses.forEach(function (e) {
            if (key && dateKey(e.date).slice(0, 7) !== key) return;
            var b = statsBucketInto(byCur, expenseCurrency(e));
            var amt = expenseOriginalAmount(e);
            b.total = round2(b.total + amt);
            b.count++;
            b.myShare = round2(b.myShare + myShareOf(e));
            var c = catLabel(e.category);
            b.cats[c] = round2((b.cats[c] || 0) + amt);
            expensePayments(e).forEach(function (pay) {
              b.paidBy[pay.name] = round2((b.paidBy[pay.name] || 0) + pay.amount);
            });
            expenseShares(e).forEach(function (sh) {
              b.shareBy[sh.member.name] = round2((b.shareBy[sh.member.name] || 0) + sh.amount);
            });
          });
          if (!key) {
            // 舊後端全部總額以 totalsByCurrency 為準（原始幣別，不自己換算）
            var backendTotals = S.totalsByCurrency || {};
            var backendPersonal = S.personalByCurrency || {};
            Object.keys(backendTotals).forEach(function (cur) {
              var b = statsBucketInto(byCur, cur);
              var t = Number(backendTotals[cur]);
              if (isFinite(t)) b.total = round2(t);
              var mine = Number(backendPersonal[cur]);
              if (backendPersonal[cur] != null && isFinite(mine)) b.myShare = round2(mine);
            });
          }
        }
        // 本機剛新增、快照還沒確認的支出補進本月/全部，避免統計倒退
        if (!key || key === taipeiMonthKey()) {
          pendingExpenses.forEach(function (p) {
            if (!sameGroupId(p.groupId, S.group && S.group.id)) return;
            var cur = expenseCurrency(p.expense);
            if (!S.statsByMonth && !key && (S.totalsByCurrency || {})[cur] == null) return;
            var b = statsBucketInto(byCur, cur);
            var amt = expenseOriginalAmount(p.expense);
            b.total = round2(b.total + amt);
            b.count++;
            b.myShare = round2(b.myShare + myShareOf(p.expense));
            var c = catLabel(p.expense.category);
            b.cats[c] = round2((b.cats[c] || 0) + amt);
            expensePayments(p.expense).forEach(function (pay) {
              b.paidBy[pay.name] = round2((b.paidBy[pay.name] || 0) + pay.amount);
            });
            expenseShares(p.expense).forEach(function (sh) {
              b.shareBy[sh.member.name] = round2((b.shareBy[sh.member.name] || 0) + sh.amount);
            });
          });
        }
        return byCur;
      }
      function renderStats() {
        var key = statShowAll ? null : statMonth;
        var byCur = statsForMonth(key);
        function bucket(cur) { return statsBucketInto(byCur, cur); }
        // 台幣卡永遠顯示；外幣依實際幣別各一卡（群組幣別是外幣時先顯示該卡）
        bucket("TWD");
        if (S.group.currency && S.group.currency !== "TWD") bucket(S.group.currency);
        var curs = sortedCurrencies(Object.keys(byCur));
        var activeCurs = curs.filter(function (cur) { return byCur[cur].count > 0 || Math.abs(byCur[cur].total) > 0.005; });
        var totalCount = curs.reduce(function (acc, cur) { return acc + byCur[cur].count; }, 0);

        var labelBtn = document.getElementById("statMonthLabel");
        labelBtn.textContent = monthKeyLabel(statMonth) + (statMonth === taipeiMonthKey() ? "（本月）" : "");
        labelBtn.classList.toggle("on", !statShowAll);
        document.getElementById("statAllMonths").classList.toggle("on", statShowAll);
        document.getElementById("statNextMonth").disabled = statMonth >= taipeiMonthKey();
        document.getElementById("statPrevMonth").disabled = false;

        document.getElementById("statTotal").textContent = activeCurs.length
          ? activeCurs.map(function (cur) { return money(byCur[cur].total, cur); }).join(" + ")
          : money(0, S.group.currency);
        document.getElementById("statCap").textContent =
          S.group.name + " " + (key ? monthKeyLabel(key) : "總") + "支出 · 共 " + totalCount + " 筆" +
          (activeCurs.length > 1 ? " · 依幣別分開計算（不換算）" : "");
        // 與上月比較（依幣別分開；上月無資料顯示 —）
        var cmpEl = document.getElementById("statCompare");
        if (!key) {
          cmpEl.textContent = "";
        } else {
          var prev = statsForMonth(shiftMonthKey(key, -1));
          var cmpCurs = sortedCurrencies(Object.keys(byCur).concat(Object.keys(prev))
            .filter(function (cur, i, arr) { return arr.indexOf(cur) === i; })
            .filter(function (cur) {
              return (byCur[cur] && byCur[cur].count > 0) || (prev[cur] && prev[cur].count > 0);
            }));
          cmpEl.textContent = cmpCurs.length ? cmpCurs.map(function (cur) {
            var nowTotal = byCur[cur] ? byCur[cur].total : 0;
            var prevTotal = prev[cur] ? prev[cur].total : 0;
            if (!prev[cur] || prev[cur].count === 0 || Math.abs(prevTotal) < 0.005) {
              return cur + " 較上月 —";
            }
            var diff = round2(nowTotal - prevTotal);
            var pct = Math.round(diff / Math.abs(prevTotal) * 100);
            return cur + " 較上月 " + (diff > 0 ? "+" : diff < 0 ? "−" : "±") +
              money(Math.abs(diff), cur) + "（" + (pct > 0 ? "+" : "") + pct + "%）";
          }).join(" · ") : "較上月 —";
        }

        var cardCurs = curs.slice();
        var cardsHtml = cardCurs.map(function (cur) {
          var b = byCur[cur];
          return '<div class="currency-card' + (cur === "TWD" ? " twd" : "") + '">' +
            '<div class="cc-label">' + esc(curLabel(cur)) + "</div>" +
            '<div class="cc-total">' + esc(money(b.total, cur)) + "</div>" +
            '<div class="cc-sub">我的花費 <b>' + esc(money(round2(b.myShare), cur)) + "</b><br>" +
            b.count + " 筆支出</div></div>";
        }).join("");
        if (key && !activeCurs.length) {
          cardsHtml = '<div class="empty" style="grid-column:1/-1"><span class="big">🗓️</span>' +
            monthKeyLabel(key) + '無支出</div>';
        } else if (cardCurs.length === 1) {
          cardsHtml += '<div class="currency-card"><div class="cc-label">外幣</div>' +
            '<div class="cc-total">—</div><div class="cc-sub">尚無外幣支出<br>新增支出時可選幣別</div></div>';
        }
        document.getElementById("currencyCards").innerHTML = cardsHtml;

        // 個人花費：依幣別分開，每種幣別一張圓餅圖 + 每人分攤
        var pBox = document.getElementById("personalStats");
        if (!activeCurs.length) {
          pBox.innerHTML = '<div class="empty"><span class="big">🥧</span>' + (key ? monthKeyLabel(key) + '無支出' : '還沒有支出可以統計') + '</div>';
        } else {
          pBox.innerHTML = activeCurs.map(function (cur) {
            var b = byCur[cur];
            var people = Object.keys(b.shareBy).map(function (name, i) {
              return { name: name, value: round2(b.shareBy[name]),
                paid: round2(b.paidBy[name] || 0), color: PIE_COLORS[i % PIE_COLORS.length] };
            }).sort(function (x, y) { return y.value - x.value; });
            var shareTotal = people.reduce(function (acc, pp) { return acc + pp.value; }, 0);
            var head = activeCurs.length > 1
              ? '<div class="cur-head">' + esc(curLabel(cur)) + "</div>" : "";
            if (shareTotal <= 0) return head;
            var slices = people.filter(function (pp) { return pp.value > 0; });
            return head + '<div class="pie-wrap">' + pieSvg(slices, shareTotal) + "</div>" +
              people.map(function (pp) {
                var pct = shareTotal ? Math.round(pp.value / shareTotal * 100) : 0;
                return '<div class="legend-row"><span class="dot" style="background:' + pp.color + '"></span>' +
                  '<span class="name">' + esc(pp.name) +
                  (S.me && pp.name === S.me.name ? "（我）" : "") +
                  '<span class="sub">先付 ' + esc(money(pp.paid, cur)) + "</span></span>" +
                  '<span class="amt">' + esc(money(pp.value, cur)) + '</span><span class="pct">' + pct + "%</span></div>";
              }).join("");
          }).join("");
        }

        var box = document.getElementById("statBars");
        if (!activeCurs.length) {
          box.innerHTML = '<div class="empty"><span class="big">📊</span>' + (key ? monthKeyLabel(key) + '無支出' : '還沒有支出可以統計') + '</div>';
          return;
        }
        box.innerHTML = activeCurs.map(function (cur) {
          var b = byCur[cur];
          var cats = Object.keys(b.cats).sort(function (x, y) { return b.cats[y] - b.cats[x]; });
          var max = cats.length ? b.cats[cats[0]] : 1;
          var head = activeCurs.length > 1
            ? '<div class="cur-head">' + esc(curLabel(cur)) + "</div>" : "";
          return head + cats.map(function (c) {
            var pct = b.total ? Math.round(b.cats[c] / b.total * 100) : 0;
            return '<div class="stat-row"><div class="top"><span>' + catIcon(c) + " " + esc(c) +
              '</span><span>' + esc(money(b.cats[c], cur)) + ' <span class="pct">' + pct + '%</span></span></div>' +
              '<div class="bar"><i style="width:' + Math.max(3, b.cats[c] / max * 100) + '%"></i></div></div>';
          }).join("");
        }).join("");
      }

      /* ================= 帳本切換 / 建立 ================= */
      var PURPOSES = [
        ["旅行", "✈️"], ["聚餐", "🍽️"], ["家庭", "🏠"], ["室友", "🏡"],
        ["情侶", "💑"], ["工作", "💼"], ["其他", "🧾"]
      ];
      var CURRENCIES = ["TWD", "JPY", "KRW", "USD", "EUR", "THB"];
      var newGroup = { purpose: "旅行", currency: "TWD" };

      function purposeIcon(p) {
        for (var i = 0; i < PURPOSES.length; i++) if (PURPOSES[i][0] === p) return PURPOSES[i][1];
        return "🧾";
      }
      function renderGroups() {
        var pBox = document.getElementById("purposeChips");
        pBox.innerHTML = PURPOSES.map(function (p) {
          return '<button type="button" class="chip' + (newGroup.purpose === p[0] ? " on" : "") +
            '" data-purpose="' + p[0] + '">' + p[1] + " " + p[0] + "</button>";
        }).join("");
        pBox.querySelectorAll("[data-purpose]").forEach(function (btn) {
          btn.addEventListener("click", function () { newGroup.purpose = btn.getAttribute("data-purpose"); markChipOn(pBox, btn); });
        });

        var cBox = document.getElementById("currencyChips");
        cBox.innerHTML = CURRENCIES.map(function (c) {
          return '<button type="button" class="chip' + (newGroup.currency === c ? " on" : "") +
            '" data-currency="' + c + '">' + sym(c) + " " + c + "</button>";
        }).join("");
        cBox.querySelectorAll("[data-currency]").forEach(function (btn) {
          btn.addEventListener("click", function () { newGroup.currency = btn.getAttribute("data-currency"); markChipOn(cBox, btn); });
        });
      }
      document.getElementById("groupTitle").addEventListener("click", showHome);
      document.getElementById("homeBtn").addEventListener("click", showHome);
      document.getElementById("homeCreate").addEventListener("click", function () {
        renderGroups();
        openPage("pageGroups");
        requestAnimationFrame(function () { document.getElementById("newGroupName").focus(); });
      });
      var creatingGroup = false;
      document.getElementById("createGroup").addEventListener("click", function () {
        if (creatingGroup) return;
        var name = document.getElementById("newGroupName").value.trim();
        if (!name) { toast("請先輸入群組名稱"); document.getElementById("newGroupName").focus(); return; }
        creatingGroup = true;
        this.setAttribute("disabled", "");
        var created = { id: uid(), name: name, currency: newGroup.currency,
          purpose: newGroup.purpose, isCreator: true, memberCount: 1, isLocal: true,
          expenses: [], transfers: [], balances: [], settle: [],
          members: S.me ? [S.me] : [] };
        // 記住待確認的本機群組，同步快照還沒包含它時不可被覆蓋消失
        rememberPendingGroup(created);
        S.groups.push(created);
        // 本機新群組還沒有正式邀請連結，先清空不沿用舊群組的
        S.inviteLink = inviteLinkForGroup(created);
        document.getElementById("newGroupName").value = "";
        closePages();
        showHome();
        sendAction({ type: "create_group", name: name, currency: newGroup.currency, purpose: newGroup.purpose }, {
          onSuccess: function () {
            creatingGroup = false;
            document.getElementById("createGroup").removeAttribute("disabled");
          },
          onError: function (err, message) {
            // 建立失敗就移除本機假群組，不留著讓後續記帳送出 local id 被拒
            creatingGroup = false;
            document.getElementById("createGroup").removeAttribute("disabled");
            removeGroupLocally(created);
            showHome();
            toast(message + "（群組「" + name + "」還沒建立，請再試一次）");
          }
        });
        if (!inTG && !canUseApiTransport()) toast("已建立群組「" + name + "」（預覽模式）");
      });

      /* ================= 邀請成員 ================= */
      function currentInviteLink() {
        // 依目前群組即時產生，不讀可能屬於舊群組的 S.inviteLink
        return syncInviteLink();
      }
      function renderMembers() {
        var link = currentInviteLink();
        // 連結區塊永遠顯示：有正式雜湊連結就顯示連結+複製/分享；
        // 本機群組（還沒正式 id）顯示「產生中」並停用按鈕，
        // 等快照確認後 applySnapshot 會重繪成正式連結
        document.getElementById("inviteLinkBox").style.display = "";
        document.getElementById("inviteFallback").style.display = "none";
        document.getElementById("inviteLinkText").textContent = link || "邀請連結產生中…";
        document.getElementById("copyInvite").disabled = !link;
        document.getElementById("shareInvite").disabled = !link;
        document.getElementById("memberList").innerHTML = S.members.map(function (m) {
          var tgTag = m.username ? "@" + m.username
            : ((m.telegramId || m.tgId || m.telegram_id) ? "已綁定 TG"
            : ((m.virtual || m.isVirtual) ? "虛擬成員" : ""));
          return '<div class="member-row" style="cursor:default">' + avatarHtml(m.name, true) +
            '<span class="name">' + esc(m.name) +
            (S.me && String(m.id) === String(S.me.id) ? "（我）" : "") +
            (tgTag ? '<span class="tg-badge">' + esc(tgTag) + "</span>" : "") +
            "</span></div>";
        }).join("");
      }
      document.getElementById("copyInvite").addEventListener("click", function () {
        var link = currentInviteLink();
        if (!link) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(link).then(function () { toast("已複製邀請連結"); },
            function () { toast("複製失敗，請長按連結複製"); });
        } else { toast("請長按連結複製"); }
      });
      document.getElementById("shareInvite").addEventListener("click", function () {
        var link = currentInviteLink();
        if (!link) return;
        var text = "加入「" + (S.group.name || "分帳") + "」一起分帳記帳";
        var shareUrl = "https://t.me/share/url?url=" + encodeURIComponent(link) +
          "&text=" + encodeURIComponent(text);
        if (tg && tg.openTelegramLink) {
          try { tg.openTelegramLink(shareUrl); return; } catch (e) {}
        }
        window.open(shareUrl, "_blank");
      });
      // 群組還沒拿到正式 id 時不可送 local-xxx（後端會落到別的群組或拒絕）：
      // 先強制同步，拿到正式 id 再執行；仍不行就明確告知、不做樂觀假象
      function withFormalGroupId(recovered, fn) {
        var gid = numericId(S.group && S.group.id);
        if (gid != null || !canUseApiTransport()) { fn(gid); return; }
        if (!recovered) {
          toast("群組同步中…");
          fetchLatestState(false, { force: true }).then(function () {
            withFormalGroupId(true, fn);
          });
          return;
        }
        toast("群組還在建立同步中，請稍候再試一次");
      }
      document.getElementById("joinGroup").addEventListener("click", function () {
        withFormalGroupId(false, function (gid) {
          // 本機先把自己加進成員列表；API 快照確認後不遺失
          if (S.me) {
            ensureMemberLocal(S.me.name, S.group.id, S.me.id);
            renderHeader();
            renderMembers();
            renderAddForm();
          }
          sendAction({ type: "join_group", groupId: gid != null ? gid : S.group.id });
          if (!inTG && !canUseApiTransport()) toast("已加入帳本（預覽模式）");
        });
      });
      document.getElementById("newMemberName").addEventListener("keydown", function (e) {
        if (e.key === "Enter") document.getElementById("addMember").click();
      });
      document.getElementById("addMember").addEventListener("click", function () {
        var input = document.getElementById("newMemberName");
        var name = input.value.trim();
        if (!name) { toast("請先輸入成員名字"); input.focus(); return; }
        if (S.members.some(function (m) { return m.name === name; })) { toast("「" + name + "」已經是成員了"); return; }
        withFormalGroupId(false, function (gid) {
          if (S.members.some(function (m) { return m.name === name; })) {
            toast("「" + name + "」已經是成員了");
            return;
          }
          var member = ensureMemberLocal(name, S.group.id);
          input.value = "";
          renderHeader();
          renderMembers();
          renderAddForm();
          sendAction({ type: "add_member", groupId: gid != null ? gid : S.group.id, name: name }, {
            onError: function (err, message) {
              // 加入失敗就移除本機假成員並還原輸入，避免之後記帳用到 local id
              if (numericId(member.id) == null) {
                S.members = S.members.filter(function (m) { return m !== member; });
                pendingMembers = pendingMembers.filter(function (p) { return p.name !== name; });
                syncMemberCount();
                renderHeader();
                renderMembers();
                renderAddForm();
              }
              input.value = name;
              toast(message + "（「" + name + "」還沒加入，請再試一次）");
            }
          });
          if (!inTG && !canUseApiTransport()) toast("已加入成員「" + name + "」（預覽模式）");
        });
      });

      /* ================= 初始化 ================= */
      function renderAll() {
        // 子頁面（結算/統計/帳本/成員）開啟時才渲染，首屏不做多餘工作
        renderHeader();
        renderList();
      }
      // 結算/統計/邀請頁每次打開重算並拉最新，確保含別人剛新增的紀錄
      document.querySelector('[data-open="pageSettle"]').addEventListener("click", function () { renderSettle(); fetchLatestState(); });
      document.querySelector('[data-open="pageStats"]').addEventListener("click", function () { renderStats(); fetchLatestState(); });
      document.getElementById("statPrevMonth").addEventListener("click", function () {
        statMonth = shiftMonthKey(statMonth, -1); statShowAll = false; renderStats();
      });
      document.getElementById("statNextMonth").addEventListener("click", function () {
        if (statMonth >= taipeiMonthKey()) return;
        statMonth = shiftMonthKey(statMonth, 1); statShowAll = false; renderStats();
      });
      document.getElementById("statMonthLabel").addEventListener("click", function () {
        statMonth = taipeiMonthKey(); statShowAll = false; renderStats();
      });
      document.getElementById("statAllMonths").addEventListener("click", function () {
        statShowAll = true; renderStats();
      });
      document.querySelector('[data-open="pageInvite"]').addEventListener("click", function () { renderMembers(); fetchLatestState(); });
      renderAll();
      showHome();
      fetchLatestState();
      // 回到前景立刻同步；停留期間每 30 秒自動同步（背景不打 API，降低 tunnel 負載）
      document.addEventListener("visibilitychange", function () {
        if (document.visibilityState === "visible") fetchLatestState();
      });
      window.addEventListener("focus", function () { fetchLatestState(); });
      window.addEventListener("pageshow", function () { fetchLatestState(); });
      setInterval(function () {
        if (document.visibilityState === "visible") fetchLatestState();
      }, 30000);
