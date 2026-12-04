// pages/Invoices.jsx — Invoice table with status badges and tabs
// Globals used: INVOICES (data.jsx) · PageHeader, Button, Tabs, SearchBar, FilterBtn, Avatar, Badge, Icon, SortTH, useSort, applySort (shared.jsx)

const invParseShortDate = (s) => {
  const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const parts = String(s).split(' ');
  const day = Number(parts[0]) || 0;
  const mon = MONTHS.indexOf(parts[1]);
  const yr = parts[2] ? Number(parts[2]) : 2026;
  return yr * 372 + Math.max(mon, 0) * 31 + day;
};
const INV_SORT_ACCESSORS = {
  num: (i) => i.num || '',
  client: (i) => i.client || '',
  service: (i) => i.service || '',
  date: (i) => invParseShortDate(i.date),
  amount: (i) => Number(String(i.amount).replace(/[^0-9.-]/g, '')) || 0,
  status: (i) => i.status || '',
  due: (i) => invParseShortDate(i.due),
};

const InvoicesScreen = ({ onNavigate }) => {
  const cfg = useTerms();
  const [tab, setTab] = React.useState('all');
  const isMobile = useIsMobile();
  const [sort, onSort] = useSort();
  const [page, setPage] = React.useState(1);
  const [pageSize, setPageSize] = React.useState(50);
  const sorted = sort ? applySort(INVOICES, sort, INV_SORT_ACCESSORS) : INVOICES;
  const totalPages = Math.max(1, Math.ceil(sorted.length / pageSize));
  const pageClamped = Math.min(page, totalPages);
  const rows = sorted.slice((pageClamped - 1) * pageSize, pageClamped * pageSize);
  const cols = '20px 138px 1fr 150px 72px 90px 100px 82px 28px'; // wider Invoice col for INV-<BR>-<YYYY>-#### numbers
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Invoices" subtitle={`Manage ${term('client', 'singular', cfg).toLowerCase()} billing and payments`} settingsCat="invoicing" onNavigate={onNavigate}>
        <Button variant="secondary" icon="download" size="sm">Export</Button>
        <Button variant="primary" icon="plus" size="sm">Create Invoice</Button>
      </PageHeader>
      <div style={{ display:'flex', gap:10, marginBottom:16, alignItems:'center', flexWrap:'wrap' }}>
        <Tabs items={[{id:'all',label:'All',count:42},{id:'draft',label:'Draft',count:5},{id:'sent',label:'Sent',count:12},{id:'paid',label:'Paid',count:22},{id:'overdue',label:'Overdue',count:3}]} active={tab} onChange={setTab} />
        <div style={{ flex:1 }} />
        <SearchBar placeholder="Search invoices…" style={{ width: isMobile ? undefined : 200, flex: isMobile ? '1 1 140px' : 'none' }} />
        <FilterBtn>Filter</FilterBtn>
        <FilterBtn icon="chevron-down">Sort</FilterBtn>
      </div>
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        {!isMobile && <div style={{ display:'grid', gridTemplateColumns:cols, gap:'0 10px', padding:'0 16px', height:38, alignItems:'center', borderBottom:'1px solid var(--border)' }}>
          <input type="checkbox" style={{ accentColor:'var(--primary)', width:14 }} />
          <SortTH label="Invoice" sortKey="num" sort={sort} onSort={onSort} />
          <SortTH label={term('client', 'singular', cfg)} sortKey="client" sort={sort} onSort={onSort} />
          <SortTH label={term('service', 'singular', cfg)} sortKey="service" sort={sort} onSort={onSort} />
          <SortTH label="Date" sortKey="date" sort={sort} onSort={onSort} />
          <SortTH label="Amount" sortKey="amount" sort={sort} onSort={onSort} />
          <SortTH label="Status" sortKey="status" sort={sort} onSort={onSort} />
          <SortTH label="Due" sortKey="due" sort={sort} onSort={onSort} />
          <div></div>
        </div>}
        {isMobile ? rows.map((inv, i) => (
          <div key={i} style={{ display:'flex', alignItems:'center', gap:11, padding:'11px 14px',
            borderBottom: i < rows.length - 1 ? '1px solid var(--border)' : 'none', cursor:'pointer' }}>
            <div style={{ flex:1, minWidth:0 }}>
              <div style={{ display:'flex', alignItems:'baseline', gap:7, minWidth:0 }}>
                <span style={{ fontSize:11.5, fontFamily:'var(--font-mono)', color:'var(--fg-tertiary)', flexShrink:0 }}>{inv.num}</span>
                <span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis' }}>{inv.client}</span>
              </div>
              <div style={{ fontSize:12, color:'var(--fg-secondary)', whiteSpace:'nowrap', overflow:'hidden', textOverflow:'ellipsis', marginTop:2 }}>{inv.service} · {inv.date}</div>
            </div>
            <div style={{ display:'flex', flexDirection:'column', alignItems:'flex-end', gap:4, flexShrink:0 }}>
              <span style={{ fontSize:13, fontWeight:600, fontFamily:'var(--font-mono)', color:'var(--fg)' }}>{inv.amount}</span>
              <Badge status={inv.status} label={inv.status.charAt(0).toUpperCase()+inv.status.slice(1)} />
            </div>
          </div>
        )) : rows.map((inv, i) => (
          <div key={i} style={{ display:'grid', gridTemplateColumns:cols, gap:'0 10px', padding:'0 16px', height:52, alignItems:'center',
            borderBottom: i < rows.length - 1 ? '1px solid var(--border)' : 'none', cursor:'pointer' }}>
            <input type="checkbox" style={{ accentColor:'var(--primary)', width:14 }} />
            <div style={{ fontSize:12, fontFamily:'var(--font-mono)', color:'var(--fg-secondary)' }}>{inv.num}</div>
            <div style={{ display:'flex', alignItems:'center', gap:8, minWidth:0 }}>
              <Avatar name={inv.client} size={26} />
              <span style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{inv.client}</span>
            </div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)', overflow:'hidden', textOverflow:'ellipsis', whiteSpace:'nowrap' }}>{inv.service}</div>
            <div style={{ fontSize:12.5, color:'var(--fg-secondary)' }}>{inv.date}</div>
            <div style={{ fontSize:13, fontWeight:600, fontFamily:'var(--font-mono)', color:'var(--fg)' }}>{inv.amount}</div>
            <Badge status={inv.status} label={inv.status.charAt(0).toUpperCase()+inv.status.slice(1)} />
            <div style={{ fontSize:12, color: inv.status === 'overdue' ? 'var(--status-error)' : 'var(--fg-secondary)' }}>{inv.due}</div>
            <div style={{ display:'flex', gap:2.5, cursor:'pointer' }}>{[0,1,2].map(j=><div key={j} style={{ width:3.5, height:3.5, borderRadius:'50%', background:'var(--fg-tertiary)' }}/>)}</div>
          </div>
        ))}
      </div>
      <Pagination page={pageClamped} pageSize={pageSize} total={sorted.length}
        onPageChange={setPage} onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
        itemLabel="invoices" style={{ marginTop: 14 }} />
    </div>
  );
};

Object.assign(window, { InvoicesScreen });
