import { Router } from 'express';
import { handleRazorpayWebhook } from '../controllers/billingController';

const router = Router();

/**
 * Payment provider webhook endpoint.
 * Intentionally NOT protected by cookie auth — authenticated strictly by
 * HMAC-SHA256 signature verification against the raw request body.
 */
router.post('/webhooks/razorpay', handleRazorpayWebhook);

export default router;
