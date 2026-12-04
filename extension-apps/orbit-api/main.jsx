// API — app de l'extension « Orbit API ».
import '../shared/app.css';
import { bootDevTool } from '../devtools/boot.jsx';

bootDevTool({ legacyKeys: ['orbit-api-client'], fileKinds: ['http'], load: () => import('../devtools/ApiApp.jsx') });
