/*************** script.js — HỢP NHẤT + TÁCH TỔNG KẾT THEO SẢN PHẨM ****************
 * - Kết nối Web Serial (RS-232)
 * - Tự trừ bì & tự lưu, có tên người cân
 * - In tem đơn 4×6cm; In A4 (12 tem/trang 4×6cm) theo lựa chọn / theo lô
 * - Tổng kết: TÁCH THEO TÊN SẢN PHẨM (mỗi SP 1 trang A4) + có trang tổng
 * - Xuất Excel (lọc theo SP); chọn nhiều dòng để in; sửa/xóa; LocalStorage
 * - Bản quyền hiển thị trên phần mềm: © NGUYỄN BÁ SÁNG
 ************************************************************************************/

/******** UTIL ********/
const $ = (id)=>document.getElementById(id);
const fmt = (n)=> (isFinite(n)?(+n).toFixed(3):"0.000");
const nowStr = ()=>{const d=new Date(),p=x=>String(x).padStart(2,"0");return `${p(d.getDate())}/${p(d.getMonth()+1)}/${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;};
const uuid = ()=> (crypto.randomUUID?crypto.randomUUID():Math.random().toString(36).slice(2));
const esc = (s)=>String(s).replace(/[&<>"']/g,c=>({ "&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;" }[c]));

/******** STATE ********/
let port, reader, keepReading=false, currentLive={val:null,unit:'kg'};
let lotCursor=1, lotIndex=1, rows=[]; loadState();
let lastSavedVal=null,lastSaveAt=0; const SAVE_COOLDOWN=1500, MIN_DELTA=0.005;

/******** SERIAL ********/
const log=(m)=>{$("log") && ($("log").textContent+=m+"\n", $("log").scrollTop=$("log").scrollHeight);};
const setStatus=(s)=>{$("status") && ($("status").textContent=s);};

function parseWeightLine(line){
  const unitMatch=line.match(/\b(mg|g|kg|lb|pcs|%)\b/i);
  const unit=unitMatch?unitMatch[1].toLowerCase():'g';
  const num=line.replace(',','.').match(/[-+]?\d+(\.\d+)?/);
  if(!num) return null;
  let v=parseFloat(num[0]);
  if(unit==='g') v/=1000; if(unit==='mg') v/=1e6; if(unit==='lb') v*=0.45359237;
  return {val:v, unit:'kg'};
}

async function readLoop(){
  const dec=new TextDecoderStream(); port.readable.pipeTo(dec.writable);
  const lines=dec.readable.pipeThrough(new TransformStream({
    start(){this.buf=""}, transform(chunk,ctl){this.buf+=chunk;const parts=this.buf.split(/\r?\n/);this.buf=parts.pop();parts.forEach(p=>ctl.enqueue(p));}
  }));
  reader=lines.getReader(); keepReading=true; setStatus("Đang đọc dữ liệu…"); log("Bắt đầu đọc…");
  try{
    while(keepReading){
      const {value,done}=await reader.read(); if(done) break; if(!value) continue;
      log("RX: "+value);
      const p=parseWeightLine(value.trim());
      if(p){
        currentLive=p;
        $("liveWeight") && ($("liveWeight").textContent=fmt(p.val));
        $("liveUnit") && ($("liveUnit").textContent=p.unit);
        autoCalc(); tryAutoSave(p.val);
      }
    }
  }catch(e){log("Lỗi đọc: "+e.message);} finally{reader?.releaseLock();}
}

/******** CONNECT UI ********/
$("connect")?.addEventListener("click",async()=>{
  try{
    if(!("serial" in navigator)){alert("Hãy dùng Chrome/Edge (HTTPS hoặc localhost) để dùng Web Serial.");return;}
    const opt={baudRate:+$("baud").value,dataBits:+$("dataBits").value,parity:$("parity").value,stopBits:+$("stopBits").value,flowControl:'none'};
    port=await navigator.serial.requestPort(); await port.open(opt);
    $("connect").disabled=true; $("disconnect").disabled=false;
    setStatus(`Kết nối: baud=${opt.baudRate}, ${opt.dataBits}${opt.parity[0].toUpperCase()}${opt.stopBits}`);
    await readLoop();
  }catch(e){
    setStatus(String(e).includes("No port selected")?"Chưa chọn cổng.":"Lỗi kết nối.");
    log("Không thể mở cổng: "+e.message);
  }
});
$("disconnect")?.addEventListener("click",async()=>{
  try{keepReading=false;await reader?.cancel();await port?.close();}catch{}
  $("connect") && ($("connect").disabled=false);
  $("disconnect") && ($("disconnect").disabled=true);
  setStatus("Đã ngắt kết nối"); log("Ngắt kết nối.");
});

/******** CAPTURE & CALC ********/
$("capGross")?.addEventListener("click",()=>{if(currentLive.val==null)return alert("Chưa có dữ liệu.");$("gross").value=fmt(currentLive.val);autoCalc();});
$("capTare") ?.addEventListener("click",()=>{if(currentLive.val==null)return alert("Chưa có dữ liệu.");$("tare").value =fmt(currentLive.val);autoCalc();});
["gross","tare"].forEach(id=>$(id)?.addEventListener("input",autoCalc));
function autoCalc(){const g=+($("gross")?.value||0),t=+($("tare")?.value||0);$("net") && ($("net").value=fmt(Math.max(g-t,0)));}

/******** AUTO SAVE (tự trừ bì & lưu khi có dữ liệu cân) ********/
function tryAutoSave(grossKg){
  if(!$("autoSaveOnData")?.checked) return;
  const product=$("product")?.value.trim(); const tare=+($("tare")?.value||0);
  if(!product || !(grossKg>0)) return; const net=grossKg-tare; if(!(net>0)) return;
  const now=Date.now();
  if(lastSavedVal!==null && Math.abs(grossKg-lastSavedVal)<MIN_DELTA) return;
  if(now-lastSaveAt<SAVE_COOLDOWN) return;

  $("gross").value=fmt(grossKg); $("net").value=fmt(net);
  handleSave($("autoPrintOnSave")?.checked);
  lastSavedVal=grossKg; lastSaveAt=now;
}

/******** SAVE / FINALIZE ********/
$("saveOnly") ?.addEventListener("click",()=>handleSave(false));
$("savePrint")?.addEventListener("click",()=>handleSave(true));
$("finalize")  ?.addEventListener("click",finalizeLot);
$("finalizePrintA4")?.addEventListener("click",()=> finalizeLot(true));

function validateForm(){
  const product=$("product")?.value.trim(); const gross=+($("gross")?.value||0); const net=+($("net")?.value||0);
  if(!product) return alert("Nhập TÊN SẢN PHẨM"),false;
  if(!(gross>0)) return alert("Gross phải > 0"),false;
  if(!(net>0))   return alert("Net phải > 0"),false;
  return true;
}

function handleSave(shouldPrint){
  if(!validateForm()) return;
  const row={
    id:uuid(), ts:new Date().toISOString(), timeText:nowStr(),
    product:$("product").value.trim(),
    gross:+$("gross").value, tare:+($("tare").value||0), net:+$("net").value,
    operator:$("operator")?.value.trim()||"", note:$("note")?.value.trim()||"",
    lot:lotIndex, lotSeq:lotCursor
  };
  rows.push(row); lotCursor++;
  saveState(); renderTable(); renderSumTable(); rebuildExportFilter();
  if(shouldPrint) printLabel(row);

  const target=+($("lotTarget")?.value||6);
  if($("autoFinalize")?.checked && (lotCursor-1)>=target) finalizeLot();
  $("gross").value=""; $("net").value=""; // giữ tare, product, operator
}

/* finalize: in tem A4 + in bảng tổng kết LÔ (tách theo SP), rồi tăng lô */
function finalizeLot(printTemA4=false){
  const target=+($("lotTarget")?.value||6);
  const lotRows=rows.filter(r=>r.lot===lotIndex);
  const count=lotRows.length;
  if(count===0){ alert("Chưa có dữ liệu trong lô này để tổng kết."); return; }
  if(count<target){
    const ok=confirm(`Lô #${lotIndex} mới có ${count}/${target} lần.\nBạn có muốn tổng kết sớm không?`);
    if(!ok) return;
  }
  if(printTemA4) printA4ForLot(lotIndex, lotRows, true);  // 12 tem/trang, đệm trống
  printLotSummary(lotIndex, lotRows);                     // Bảng tổng kết theo SP

  lotIndex++; lotCursor=1;
  saveState(); renderTable(); renderSumTable();
}

/******** TABLE + SELECT ********/
$("search")?.addEventListener("input",renderTable);
$("chkAll") ?.addEventListener("change",()=>{ document.querySelectorAll('#tbl tbody input[type="checkbox"].rowchk').forEach(c=>c.checked=$("chkAll").checked); });

function renderTable(){
  const tb = $("tbl")?.querySelector("tbody"); if(!tb) return;
  tb.innerHTML="";
  const q=$("search")?.value.trim().toLowerCase()||"";
  let sumG=0,sumT=0,sumN=0,idx=1;

  for(const r of rows){
    const text=(r.product+" "+(r.note||"")+" "+(r.operator||"")).toLowerCase();
    if(q && !text.includes(q)) continue;
    const tr=document.createElement("tr");
    tr.innerHTML=`
      <td style="text-align:center"><input class="rowchk" type="checkbox" data-id="${r.id}" /></td>
      <td>${idx++}</td>
      <td>${r.timeText}</td>
      <td>${esc(r.product)}</td>
      <td>${fmt(r.gross)}</td>
      <td>${fmt(r.tare)}</td>
      <td><b>${fmt(r.net)}</b></td>
      <td>${r.lot}.${r.lotSeq}</td>
      <td>${esc(r.operator||"")}</td>
      <td>${esc(r.note||"")}</td>
      <td>
        <button class="btn" data-act="print" data-id="${r.id}">In</button>
        <button class="btn" data-act="edit"  data-id="${r.id}">Sửa</button>
        <button class="btn danger" data-act="del" data-id="${r.id}">Xoá</button>
      </td>`;
    tb.appendChild(tr);
    sumG+=r.gross; sumT+=r.tare; sumN+=r.net;
  }
  $("sumGross") && ($("sumGross").textContent=fmt(sumG));
  $("sumTare")  && ($("sumTare").textContent =fmt(sumT));
  $("sumNet")   && ($("sumNet").textContent  =fmt(sumN));

  tb.querySelectorAll("button").forEach(b=>{
    const id=b.dataset.id;
    b.addEventListener("click",()=>{
      if(b.dataset.act==="del"){
        if(confirm("Xoá dòng này?")){
          rows=rows.filter(x=>x.id!==id);
          saveState(); renderTable(); renderSumTable(); rebuildExportFilter();
        }
      }else if(b.dataset.act==="print"){
        printLabel(rows.find(x=>x.id===id));
      }else if(b.dataset.act==="edit"){
        openEdit(id);
      }
    });
  });
}

function getSelectedRows(){
  const ids=[...document.querySelectorAll('#tbl tbody input[type="checkbox"].rowchk:checked')].map(c=>c.dataset.id);
  return rows.filter(r=>ids.includes(r.id));
}

function openEdit(id){
  const r=rows.find(x=>x.id===id); if(!r) return;
  $("editId").value=r.id;
  $("editProduct").value=r.product; $("editGross").value=fmt(r.gross);
  $("editTare").value=fmt(r.tare);   $("editNet").value=fmt(r.net);
  $("editOperator").value=r.operator||""; $("editNote").value=r.note||"";
  const recalc=()=>{const g=+$("editGross").value||0,t=+$("editTare").value||0;$("editNet").value=fmt(Math.max(g-t,0));};
  $("editGross").oninput=recalc; $("editTare").oninput=recalc;
  $("btnSaveEdit").onclick=()=>{
    r.product=$("editProduct").value.trim(); r.gross=+$("editGross").value;
    r.tare=+$("editTare").value; r.net=+$("editNet").value;
    r.operator=$("editOperator").value.trim(); r.note=$("editNote").value.trim();
    saveState(); renderTable(); renderSumTable(); rebuildExportFilter();
  };
  $("editDlg").showModal();
}

/******** PRINT — tem đơn & A4 4×6cm ********/
function labelHtml(r){
  return `
    <div class="label">
      <div class="top">
        <img src="logo.png" alt="logo"/>
        <div>
          <h3>PHIẾU CÂN – Lần ${r.lot}.${r.lotSeq}</h3>
          <div class="muted">VIET HAN – AN TÂM · AN TOÀN · AN PHÁT</div>
        </div>
      </div>
      <div class="row"><div class="muted">Ngày giờ</div><div>${r.timeText}</div></div>
      <div class="row"><div class="muted">Sản phẩm</div><div><b>${esc(r.product)}</b></div></div>
      <div class="row"><div class="muted">Người cân</div><div>${esc(r.operator||"")}</div></div>
      <hr/>
      <div class="row"><div>GROSS</div><div class="big">${fmt(r.gross)} kg</div></div>
      <div class="row"><div>TARE</div><div class="big">${fmt(r.tare)} kg</div></div>
      <div class="row"><div>NET</div><div class="big">${fmt(r.net)} kg</div></div>
      ${r.note?`<div class="row"><div class="muted">Ghi chú</div><div>${esc(r.note)}</div></div>`:""}
      <hr/>
      <div class="row"><div class="muted">Lô</div><div>#${r.lot}.${r.lotSeq}</div></div>
    </div>`;
}
function printLabel(r){
  if(!r) return;
  const area=$("printArea"); if(!area) return;
  area.innerHTML=labelHtml(r); area.style.display="block";
  window.print(); setTimeout(()=>{area.style.display="none";},300);
}

function miniHtml(r){
  const isPh = r.__placeholder;
  return `
    <div class="mini${isPh ? " placeholder" : ""}">
      <div class="top">
        <img src="logo.png" alt="logo"/>
        <div><h4>${isPh?"— (Trống)":`Phiếu cân ${r.lot}.${r.lotSeq}`}</h4><div class="muted">VIET HAN</div></div>
      </div>
      <div class="row"><span class="muted">Thời gian</span><span>${isPh?"—":r.timeText}</span></div>
      <div class="row"><span class="muted">SP</span><span class="b">${isPh?"—":esc(r.product)}</span></div>
      <div class="row"><span class="muted">Người cân</span><span>${isPh?"—":esc(r.operator||"")}</span></div>
      <div class="row"><span>G</span><span class="b">${isPh?"—":fmt(r.gross)} kg</span></div>
      <div class="row"><span>T</span><span class="b">${isPh?"—":fmt(r.tare)} kg</span></div>
      <div class="row"><span>N</span><span class="b">${isPh?"—":fmt(r.net)} kg</span></div>
      ${!isPh && r.note?`<div class="row"><span class="muted">Note</span><span>${esc(r.note)}</span></div>`:""}
    </div>`;
}

/* In tem A4 theo lô (tự chia nhiều trang, 12 tem/trang) */
function printA4ForLot(lotNumber, list, fillToPage=false){
  if (!list || !list.length) { alert("Chưa có dữ liệu để in."); return; }
  const PAGE_SIZE = 12;
  const area = $("printA4Area"); if(!area) return;
  let html = "";
  for (let i = 0; i < list.length; i += PAGE_SIZE) {
    let chunk = list.slice(i, i + PAGE_SIZE);
    if (fillToPage && chunk.length < PAGE_SIZE) {
      const pad = PAGE_SIZE - chunk.length;
      for (let k = 0; k < pad; k++) {
        chunk.push({ __placeholder:true, timeText:"", product:"", operator:"", gross:0, tare:0, net:0, lot:lotNumber, lotSeq:"—", note:"" });
      }
    }
    html += `<div class="a4">${chunk.map(miniHtml).join("")}</div>`;
  }
  area.innerHTML = html; area.style.display = "block";
  window.print(); setTimeout(()=>{ area.style.display = "none"; }, 300);
}

/* In A4 theo lựa chọn (nhiều trang) */
$("printSelectedA4")?.addEventListener("click", ()=>{
  const list = getSelectedRows();
  if (!list.length) { alert("Chưa chọn dòng nào."); return; }
  const PAGE_SIZE = 12, area = $("printBatchA4Area"); if(!area) return;
  let html = "";
  for (let i = 0; i < list.length; i += PAGE_SIZE) {
    let chunk = list.slice(i, i + PAGE_SIZE);
    if (chunk.length < PAGE_SIZE) {
      const pad = PAGE_SIZE - chunk.length;
      for (let k = 0; k < pad; k++) {
        chunk.push({ __placeholder:true, timeText:"", product:"", operator:"", gross:0, tare:0, net:0, lot:"—", lotSeq:"—", note:"" });
      }
    }
    html += `<div class="a4">${chunk.map(miniHtml).join("")}</div>`;
  }
  area.innerHTML = html; area.style.display = "block";
  window.print(); setTimeout(()=>{ area.style.display = "none"; }, 300);
});

/* In tem đơn hàng loạt theo lựa chọn */
$("printSelected")?.addEventListener("click", ()=>{
  const list=getSelectedRows(); if(!list.length){ alert("Chưa chọn dòng nào."); return; }
  const area=$("printBatchArea"); if(!area) return;
  area.innerHTML = list.map(labelHtml).join("");
  area.style.display="block"; window.print(); setTimeout(()=>{area.style.display="none";},300);
});

/******** TỔNG KẾT — TÁCH THEO SẢN PHẨM ********/
/* Nút in tổng kết TẤT CẢ: tách theo sản phẩm + trang tổng cuối */
$("printSummaryAll")?.addEventListener("click", ()=>{
  printSummaryGrouped(rows, true); // true = thêm trang TỔNG HỢP cuối
});

/* In tổng kết THEO LÔ khi finalize: cũng tách theo sản phẩm */
function printLotSummary(lotNo, list){
  if(!list || !list.length) return;
  printSummaryGrouped(list, true, `BẢNG TỔNG KẾT CÂN – LÔ #${lotNo}`);
}

/* Core — tạo các trang A4 cho từng sản phẩm + (tùy chọn) 1 trang tổng */
function printSummaryGrouped(list, addGrandTotalPage=false, titlePrefix="BẢNG TỔNG KẾT CÂN"){
  if(!list || !list.length){ alert("Chưa có dữ liệu để tổng kết!"); return; }

  // Nhóm theo sản phẩm
  const groups = new Map();
  list.forEach(r=>{
    const key = (r.product || "").trim() || "(Không tên)";
    if(!groups.has(key)) groups.set(key, []);
    groups.get(key).push(r);
  });

  // Tổng chung
  const grandTotalBobin = list.length;
  const grandTotalNet   = list.reduce((s,r)=>s+r.net,0);

  const area = $("printSummaryArea"); if(!area) return;
  let html = "";

  // MỖI SẢN PHẨM = 1 TRANG .summary
  groups.forEach((rowsOfProd, prodName)=>{
    const subCount = rowsOfProd.length;
    const subNet   = rowsOfProd.reduce((s,r)=>s+r.net,0);

    const bodyRows = rowsOfProd.map((r,i)=>`
      <tr>
        <td>${i+1}</td>
        <td>${esc(r.operator||"")}</td>
        <td>${fmt(r.gross)}</td>
        <td>${fmt(r.tare)}</td>
        <td><b>${fmt(r.net)}</b></td>
        <td>${r.timeText}</td>
        <td>${r.lot}.${r.lotSeq}</td>
      </tr>
    `).join("");

    html += `
      <div class="summary">
        <h2>${esc(titlePrefix)} – ${esc(prodName)}</h2>
        <table>
          <thead>
            <tr>
              <th>STT</th>
              <th>Người cân</th>
              <th>GROSS (kg)</th>
              <th>TARE (kg)</th>
              <th>NET (kg)</th>
              <th>Ngày giờ</th>
              <th>Lô</th>
            </tr>
          </thead>
          <tbody>${bodyRows}</tbody>
          <tfoot>
            <tr>
              <td colspan="2">TỔNG BOBIN (${esc(prodName)})</td>
              <td colspan="2">${subCount}</td>
              <td><b>${fmt(subNet)}</b></td>
              <td colspan="2">© NGUYỄN BÁ SÁNG</td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  });

  // Trang TỔNG cuối (tùy chọn)
  if(addGrandTotalPage){
    html += `
      <div class="summary">
        <h2>${esc(titlePrefix)} – TỔNG HỢP</h2>
        <table>
          <thead>
            <tr><th>Tên sản phẩm</th><th>Số bobin</th><th>Tổng NET (kg)</th></tr>
          </thead>
          <tbody>
            ${[...groups.entries()].map(([k,v])=>{
              const n=v.length, t=v.reduce((s,r)=>s+r.net,0);
              return `<tr><td>${esc(k)}</td><td>${n}</td><td><b>${fmt(t)}</b></td></tr>`;
            }).join("")}
          </tbody>
          <tfoot>
            <tr>
              <td><b>TỔNG CỘNG</b></td>
              <td>${grandTotalBobin}</td>
              <td><b>${fmt(grandTotalNet)}</b></td>
            </tr>
          </tfoot>
        </table>
      </div>
    `;
  }

  area.innerHTML = html;
  area.style.display = "block";
  window.print();
  setTimeout(()=>{ area.style.display = "none"; }, 300);
}

/******** BẢNG TỔNG HỢP TRÊN UI ********/
function renderSumTable(){
  const map = new Map();
  rows.forEach(r=>{
    const key = (r.product || "").trim() || "(Không tên)";
    const rec = map.get(key) || { count: 0, net: 0 };
    rec.count++;
    rec.net += (r.net || 0);
    map.set(key, rec);
  });

  const sumTable = $("tblSum"); if(!sumTable) return;
  const tbody = sumTable.querySelector("tbody"); if(!tbody) return;

  tbody.innerHTML = "";
  map.forEach((v,k)=>{
    const tr=document.createElement("tr");
    tr.innerHTML=`<td>${esc(k)}</td><td>${v.count}</td><td>${fmt(v.net)}</td>`;
    tbody.appendChild(tr);
  });
}

/******** EXPORT + FILTER ********/
$("exportAll")?.addEventListener("click",()=>exportDetailWithFilter());
$("exportSum")?.addEventListener("click",()=>exportData(true));
$("clearAll") ?.addEventListener("click",()=>{
  if(confirm("Xoá toàn bộ dữ liệu?")){
    rows=[]; lotCursor=1; lotIndex=1;
    saveState(); renderTable(); renderSumTable(); rebuildExportFilter();
  }
});

function rebuildExportFilter(){
  const sel = $("exportProductFilter"); if(!sel) return;
  const curVal = sel.value;
  const products = Array.from(new Set(rows.map(r=>r.product.trim()).filter(Boolean))).sort();
  sel.innerHTML = `<option value="__ALL__">Tất cả sản phẩm</option>` + products.map(p=>`<option value="${esc(p)}">${esc(p)}</option>`).join("");
  if ([...sel.options].some(o=>o.value===curVal)) sel.value = curVal;
}
rebuildExportFilter();

function exportDetailWithFilter(){
  const filterVal = $("exportProductFilter")?.value || "__ALL__";
  let list = rows.slice();
  if (filterVal !== "__ALL__") list = list.filter(r=>r.product.trim() === filterVal);

  const totalBobin = list.length;
  const totalNet   = list.reduce((s,r)=>s + r.net, 0);

  const fileName = filterVal==="__ALL__" ? "DanhSachCan_ALL.xlsx" : `DanhSachCan_${filterVal}.xlsx`;
  if (typeof XLSX !== "undefined"){
    const data=[["#","Thời gian","Tên sản phẩm","Gross (kg)","Tare (kg)","Net (kg)","Lô","Người cân","Ghi chú"]];
    list.forEach((r,i)=>data.push([i+1,r.timeText,r.product,+fmt(r.gross),+fmt(r.tare),+fmt(r.net),`${r.lot}.${r.lotSeq}`,r.operator||"",r.note||""]));
    data.push([]); data.push(["Tổng số bobin", totalBobin]); data.push(["Tổng trọng lượng (NET, kg)", +fmt(totalNet)]);
    const ws=XLSX.utils.aoa_to_sheet(data);
    const wb=XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb,ws,"ChiTiet");
    XLSX.writeFile(wb,fileName);
  }else{
    alert("Không tải được XLSX – sẽ xuất CSV.");
    let csv="#,Thời gian,Tên sản phẩm,Gross (kg),Tare (kg),Net (kg),Lô,Người cân,Ghi chú\n";
    list.forEach((r,i)=>csv+=`${i+1},${r.timeText},"${r.product}",${fmt(r.gross)},${fmt(r.tare)},${fmt(r.net)},${r.lot}.${r.lotSeq},"${r.operator||""}","${r.note||""}"\n`);
    csv+=`\nTổng số bobin,${totalBobin}\nTổng trọng lượng (NET, kg),${fmt(totalNet)}\n`;
    downloadFile(fileName.replace(".xlsx",".csv"),csv);
  }
}

function exportData(isSummary){
  if(isSummary){
    const map=new Map();
    rows.forEach(r=>{const k=r.product.trim();const rec=map.get(k)||{count:0,net:0};rec.count++;rec.net+=r.net;map.set(k,rec);});
    const data=[["Tên sản phẩm","Số dòng","Tổng NET (kg)"]];
    map.forEach((v,k)=>data.push([k,v.count,+fmt(v.net)]));
    if(typeof XLSX!=="undefined"){
      const ws=XLSX.utils.aoa_to_sheet(data); const wb=XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb,ws,"TongHop"); XLSX.writeFile(wb,"TongHopSanPham.xlsx");
    }else{
      let csv="Tên sản phẩm,Số dòng,Tổng NET (kg)\n";
      map.forEach((v,k)=>csv+=`"${k}",${v.count},${fmt(v.net)}\n`);
      downloadFile("TongHopSanPham.csv",csv);
    }
  }
}
function downloadFile(name,content){
  const blob=new Blob([content],{type:"text/csv;charset=utf-8"});
  const a=document.createElement("a"); a.href=URL.createObjectURL(blob); a.download=name; a.click();
  URL.revokeObjectURL(a.href);
}

/******** PERSIST ********/
function saveState(){ localStorage.setItem("scaleAppState",JSON.stringify({rows,lotCursor,lotIndex})); }
function loadState(){ try{const s=JSON.parse(localStorage.getItem("scaleAppState")||"null"); if(s){rows=s.rows||[];lotCursor=s.lotCursor||1;lotIndex=s.lotIndex||1;}}catch{} }

/* Khởi tạo UI lần đầu */
renderTable(); renderSumTable(); rebuildExportFilter();