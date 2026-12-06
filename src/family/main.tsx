import { render } from 'preact';
import '@fontsource-variable/outfit';
import './family.css';
import { App } from './App';
import { BeltGuidePage, ProspectApp, VerifyPage } from './Public';
import { KidsApp } from './KidsApp';
import { StaffApp } from './Staff';

const path = location.pathname;
const root = document.getElementById('family')!;
const v = path === '/v/belts' ? null : /^\/v\/([A-Za-z0-9_.-]+)$/.exec(path);
if (path === '/v/belts') render(<BeltGuidePage />, root);
else if (v) render(<VerifyPage token={v[1]} />, root);
else if (path === '/family-staff' || path.startsWith('/family-staff/')) render(<StaffApp />, root);
else if (path === '/kids' || path.startsWith('/kids/')) render(<KidsApp />, root);
else if (path.startsWith('/community')) render(<ProspectApp />, root);
else render(<App />, root);
