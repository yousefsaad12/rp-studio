import { listTools as getTools } from '../services/toolService.js';

export async function listTools(req, res, next) {
  try {
    const result = await getTools(req.query.category);
    res.json(result);
  } catch (err) {
    next(err);
  }
}
