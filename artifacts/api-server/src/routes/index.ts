import { Router, type IRouter } from "express";
import healthRouter from "./health";
import generateStoreRouter from "./generate-store";

const router: IRouter = Router();

router.use(healthRouter);
router.use(generateStoreRouter);

export default router;
