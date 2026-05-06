import { Router, type IRouter } from "express";
import healthRouter from "./health";
import generateStoreRouter from "./generate-store";
import stageCloneRouter from "./stage-clone";
import approveCloneRouter from "./approve-clone";
import deepCloneRouter from "./deep-clone";
import compareRouter from "./compare";

const router: IRouter = Router();

router.use(healthRouter);
router.use(generateStoreRouter);
router.use(stageCloneRouter);
router.use(approveCloneRouter);
router.use(deepCloneRouter);
router.use(compareRouter);

export default router;
