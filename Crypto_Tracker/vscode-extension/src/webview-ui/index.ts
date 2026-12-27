import { startUi } from './main';
import { vscodeTransport } from './transport';

startUi(vscodeTransport(), document.body.dataset.surface === 'sidebar' ? 'sidebar' : 'panel');
