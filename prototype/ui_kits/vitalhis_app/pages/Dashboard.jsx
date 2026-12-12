// pages/Dashboard.jsx — Stats overview + today's schedule
// Globals used: APPOINTMENTS, TODAY_IDX, APPT_C (data.jsx) · PageHeader, Button, StatCard, Badge (shared.jsx)

const DashboardScreen = () => {
  const cfg = useTerms();
  const todayAppts = APPOINTMENTS.filter(a => a.day === TODAY_IDX).sort((a, b) => a.start.localeCompare(b.start));
  const staffOnDuty = ((window.stfStore ? window.stfStore.load().staff : window.STAFF_MEMBERS) || []).filter(m => m.status !== 'off').length;
  return (
    <div style={{ padding:'28px 28px 40px' }}>
      <PageHeader title="Dashboard" subtitle="Friday, 30 May 2026">
        <Button variant="secondary" icon="download" size="sm">Report</Button>
        <Button variant="primary" icon="plus" size="sm">New {term('appointment', 'singular', cfg)}</Button>
      </PageHeader>
      <div style={{ display:'flex', gap:12, marginBottom:28 }}>
        <StatCard icon="calendar" value="12" label={`Today's ${term('appointment', 'plural', cfg)}`} delta="+3 from yesterday" deltaUp={true} />
        <StatCard icon="users" value="240" label={`Total ${term('client', 'plural', cfg)}`} delta="+8 this month" deltaUp={true} />
        <StatCard icon="dollar-sign" value="$4,280" label="Week Revenue" delta="−$320 from last week" deltaUp={false} />
        <StatCard icon="user" value={String(staffOnDuty)} label="Staff on Duty" />
      </div>
      <div style={{ background:'var(--bg-surface)', border:'1px solid var(--border)', borderRadius:'var(--radius-xl)', boxShadow:'var(--shadow-sm)', overflow:'hidden' }}>
        <div style={{ padding:'14px 20px', borderBottom:'1px solid var(--border)', display:'flex', justifyContent:'space-between', alignItems:'center', gap:12 }}>
          <div style={{ fontSize:15, fontWeight:600, color:'var(--fg)', fontFamily:'var(--font-ui)', minWidth:0 }}>Today's Schedule</div>
          <span style={{ fontSize:12, color:'var(--fg-tertiary)', whiteSpace:'nowrap', flexShrink:0 }}>{todayAppts.length} {term('appointment', 'plural', cfg).toLowerCase()}</span>
        </div>
        {todayAppts.map((a, i) => {
          const c = APPT_C[a.type] || APPT_C.consultation;
          return (
            <div key={a.id} style={{ display:'flex', alignItems:'center', gap:14, padding:'11px 20px',
              borderBottom: i < todayAppts.length - 1 ? '1px solid var(--border)' : 'none' }}>
              <div style={{ width:4, height:34, borderRadius:2, background:c.border, flexShrink:0 }} />
              <div style={{ width:48, flexShrink:0 }}>
                <div style={{ fontSize:12, fontWeight:600, color:'var(--fg)' }}>{a.start}</div>
                <div style={{ fontSize:10.5, color:'var(--fg-tertiary)' }}>{a.end}</div>
              </div>
              <div style={{ flex:1, minWidth:0 }}>
                <div style={{ fontSize:13.5, fontWeight:500, color:'var(--fg)' }}>{a.client}</div>
                <div style={{ fontSize:12, color:'var(--fg-secondary)' }}>{a.service} · {a.staff}</div>
              </div>
              <div style={{ fontSize:11.5, color:'var(--fg-tertiary)', marginRight:8, whiteSpace:'nowrap', flexShrink:0 }}>{a.room}</div>
              <Badge status={a.status} label={a.status.charAt(0).toUpperCase() + a.status.slice(1)} />
            </div>
          );
        })}
      </div>
    </div>
  );
};

Object.assign(window, { DashboardScreen });
