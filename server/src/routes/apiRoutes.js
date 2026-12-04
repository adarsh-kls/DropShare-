import { Router } from 'express';
import healthRouter from './healthRoutes.js';
import shareRouter from './shareRoutes.js';

const apiRouter = Router();
apiRouter.use('/health', healthRouter);
apiRouter.use('/shares', shareRouter);

export default apiRouter;
