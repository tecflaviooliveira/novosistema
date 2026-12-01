import { nodeHandler } from '../lib/node-handler.mjs';
import { productionEnvironment } from '../lib/environment.mjs';

export default nodeHandler(productionEnvironment);
