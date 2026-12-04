// Base de données — app de l'extension « Orbit Base de données ».
import '../shared/app.css';
import { bootDevTool } from '../devtools/boot.jsx';

bootDevTool({ legacyKeys: ['orbit-db-ui'], fileKinds: ['sql', 'sqlite'], load: () => import('../devtools/DatabaseApp.jsx') });
