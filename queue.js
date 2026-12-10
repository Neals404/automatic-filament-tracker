'use strict';
// QUEUE.md stays the shared source of truth. Position is local to a printer.
const QueueModel = (() => {
  const machines = ['neal','rnd','either'];
  const labels = {neal:'P1S', rnd:'H2D', either:'Either'};
  const dash = '—';
  const columns = ['ID','Part','Qty done / needed','Material','Colour','Printer','Priority','Status','Due','Notes'];
  const completed = ['ID','Part','Qty','Printer','Completed','Notes'];
  const row = values => '| ' + values.join(' | ') + ' |';
  function check(ok, why='Unexpected QUEUE.md format. Check the queue tables before editing.') {
    if (!ok) throw Error(why);
  }
  // Keep original escapes in fields when writing existing Markdown back.
  function cells(line) {
    check(/^\s*\|.*\|\s*$/.test(line));
    const result = [];
    let cell = '';
    for (const c of line.trim().slice(1)) {
      if (c === '|' && (cell.match(/\\+$/)?.[0].length || 0) % 2 === 0) {
        result.push(cell.trim());
        cell = '';
      } else cell += c;
    }
    check(!cell);
    return result;
  }
  const decode = s => s.replace(/\\([\\|])/g,'$1').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&amp;/g,'&');
  const encode = s => s.replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/[\\|]/g,'\\$&');
  function machine(s) {
    if (/^(?:either|any|unassigned|[-—–])?$/i.test(s)) return 'either';
    if (/^(?:p1s|neal)\b/i.test(s)) return 'neal';
    if (/^(?:h2d|r&d|rnd)\b/i.test(s)) return 'rnd';
    throw Error('Unknown printer in QUEUE.md. Use P1S, H2D or Either.');
  }
  function table(lines, title, required) {
    const section = lines.findIndex(s=>s.trim()==='## '+title);
    check(section>=0);
    let start = section+1;
    while (start<lines.length && !lines[start].trim()) start++;
    const headers = cells(lines[start]||'');
    check(required.every((name,i)=>headers[i]===name));
    check(headers.length===required.length ||
      (required===columns && headers.length===11 && headers[10]==='Position'));
    const sep = cells(lines[start+1]||'');
    check(sep.length===headers.length && sep.every(s=>/^:?-+:?$/.test(s)));
    const rows = [];
    for (let i=start+2; i<lines.length && /^\s*\|/.test(lines[i]); i++) {
      const values = cells(lines[i]);
      if (headers.length===11 && values.length===10) values.push(dash);
      check(values.length===headers.length);
      rows.push(values);
    }
    return {start,headers,sep,rows,count:rows.length};
  }
  function load(text) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n';
    const lines = text.split(/\r?\n/);
    const open = table(lines,'Open jobs',columns);
    const done = table(lines,'Completed jobs',completed);
    check(open.start+1+open.count<done.start);
    let max = 0;
    const ids = new Set();
    for (const [id] of [...open.rows,...done.rows]) {
      check(/^Q\d+$/.test(id) && !ids.has(id),'Check the queue for missing or duplicate job IDs.');
      ids.add(id);
      max = Math.max(max,Number(id.slice(1)));
    }
    const groups = {neal:[],rnd:[],either:[]};
    for (const values of open.rows) groups[machine(decode(values[5]))].push(values);
    const position = r => /^[1-9]\d*$/.test(r[10]) ? Number(r[10]) : Infinity;
    for (const key of ['neal','rnd']) groups[key].sort((a,b)=>position(a)-position(b));
    function normalize() {
      for (const key of machines) groups[key].forEach((r,i)=>{r[10]=key==='either'?dash:String(i+1)});
    }
    function remove(id) {
      const job = open.rows.find(r=>r[0]===id);
      check(job,'This job is no longer open. Refresh the queue.');
      const group = groups[machine(decode(job[5]))];
      group.splice(group.indexOf(job),1);
      return job;
    }
    function write() {
      normalize();
      if (open.headers.length===10) {
        open.headers.push('Position');
        open.sep.push('---');
      }
      lines.splice(open.start,open.count+2,...[open.headers,open.sep,...open.rows].map(row));
      return lines.join(eol);
    }
    normalize();
    return {open,done,lines,max,groups,remove,write};
  }
  function parse(text) {
    const {groups} = load(text);
    const jobs = machines.flatMap(printer=>groups[printer].map(values=>{
      const [id,part,qty,material,colour,,priority,status,due,notes,pos] = values.map(decode);
      return {id,part,qty,material,colour,printer,priority,status,due,notes,rank:Number(pos)||0};
    }));
    return {jobs};
  }
  function move(text,id,printer,rank) {
    check(machines.includes(printer),'Choose a printer.');
    const q = load(text), job = q.remove(id), group = q.groups[printer];
    if (printer==='either' || rank===undefined) rank = group.length+1;
    check(Number.isInteger(Number(rank)) && Number(rank)>0,'Choose a valid queue position.');
    job[5] = labels[printer];
    group.splice(Number(rank)-1,0,job);
    return q.write();
  }
  function add(text,part) {
    const name = String(part??'').replace(/[\r\n\t]+/g,' ').trim();
    check(name,'Enter a part name.');
    const q = load(text);
    const id = 'Q'+String(q.max+1).padStart(3,'0');
    const job = [id,encode(name),'0 / 1',dash,dash,'Either','Normal','Queued',dash,dash,dash];
    q.open.rows.push(job);
    q.groups.either.push(job);
    return q.write();
  }
  function finish(text,id) {
    const q = load(text), job = q.remove(id);
    const quantity = job[2].match(/^(?:\d+\s*\/\s*)?([1-9]\d*)$/);
    check(quantity,'Check the required quantity in QUEUE.md before completing this job.');
    const date = new Intl.DateTimeFormat('sv-SE',{timeZone:'Asia/Kolkata',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
    q.open.rows.splice(q.open.rows.indexOf(job),1);
    q.lines.splice(q.done.start+2,0,row([id,job[1],quantity[1],job[5],date,job[9]]));
    return q.write();
  }
  return {parse,move,add,finish};
})();
