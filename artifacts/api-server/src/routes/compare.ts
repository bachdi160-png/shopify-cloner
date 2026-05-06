import { Router, type IRouter, type Request, type Response } from "express";
import { z } from "zod";
import { compareWebsites, autoFixFromReport, type ComparisonReport } from "../modules/comparison-engine.js";

const router: IRouter = Router();

// ── Compare ────────────────────────────────────────────────────────────────────

const CompareBody = z.object({
  originalUrl: z.string().url(),
  cloneUrl: z.string().url(),
});

router.post("/compare", async (req: Request, res: Response): Promise<void> => {
  const parsed = CompareBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", details: parsed.error.flatten().fieldErrors });
    return;
  }

  const { originalUrl, cloneUrl } = parsed.data;
  req.log.info({ originalUrl, cloneUrl }, "AI comparison: starting");

  try {
    const report = await compareWebsites(originalUrl, cloneUrl);

    req.log.info(
      {
        overallScore: report.overallScore,
        grade: report.grade,
        lowScoreCategories: report.lowScoreCategories,
        criticalMissing: report.criticalMissing.length,
      },
      "AI comparison complete",
    );

    res.status(200).json({ success: true, report });
  } catch (err) {
    req.log.error({ err }, "AI comparison failed");
    res.status(502).json({
      error: "Comparison failed",
      details: err instanceof Error ? err.message : String(err),
    });
  }
});

// ── Auto-Fix ───────────────────────────────────────────────────────────────────

const AutoFixBody = z.object({
  report: z.any(),
  themeFiles: z.record(z.string()),
  storeUrl: z.string().min(1),
  themeId: z.string().min(1),
  reCompare: z.boolean().default(false),
});

router.post("/compare-fix", async (req: Request, res: Response): Promise<void> => {
  const parsed = AutoFixBody.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: "Invalid body", details: parsed.error.flatten().fieldErrors });
    return;
  }

  const { report, themeFiles, storeUrl, themeId, reCompare } = parsed.data;
  const typedReport = report as ComparisonReport;

  req.log.info(
    {
      lowScoreCategories: typedReport.lowScoreCategories,
      storeUrl,
      themeId,
    },
    "Auto-fix: starting",
  );

  try {
    const fixResult = await autoFixFromReport(typedReport, themeFiles, storeUrl, themeId);

    req.log.info({ fixedFiles: fixResult.fixedFiles }, "Auto-fix complete");

    // Re-compare after fix if requested
    let newReport: ComparisonReport | undefined;
    if (reCompare && typedReport.originalUrl && typedReport.cloneUrl) {
      try {
        req.log.info("Re-running comparison after auto-fix");
        newReport = await compareWebsites(typedReport.originalUrl, typedReport.cloneUrl);
        req.log.info({ newScore: newReport.overallScore }, "Re-comparison complete");
      } catch (err) {
        req.log.warn({ err }, "Re-comparison failed (non-fatal)");
      }
    }

    res.status(200).json({
      success: true,
      fixedFiles: fixResult.fixedFiles,
      newReport,
    });
  } catch (err) {
    req.log.error({ err }, "Auto-fix failed");
    res.status(502).json({
      error: "Auto-fix failed",
      details: err instanceof Error ? err.message : String(err),
    });
  }
});

export default router;
