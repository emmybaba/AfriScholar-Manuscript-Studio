import { Router, type IRouter } from "express";
import articlesRouter from "./articles";
import healthRouter from "./health";

const router: IRouter = Router();

router.use(healthRouter);
router.use(articlesRouter);

export default router;
