// pages/Placeholder.jsx — Empty-state shown for screens not yet built out
// Globals used: Icon (shared.jsx)

const PlaceholderScreen = ({ title }) => (
  <div style={{ display:'flex', flexDirection:'column', alignItems:'center', justifyContent:'center', height:'60vh' }}>
    <Icon name="layers" size={36} color="var(--fg-tertiary)" style={{ marginBottom:14, opacity:0.35 }} />
    <div style={{ fontSize:16, fontWeight:500, color:'var(--fg-secondary)', marginBottom:6 }}>{title}</div>
    <div style={{ fontSize:13, color:'var(--fg-tertiary)' }}>This screen is not yet included in the UI kit</div>
  </div>
);

Object.assign(window, { PlaceholderScreen });
