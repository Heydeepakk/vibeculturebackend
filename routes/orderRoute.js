import express from 'express'
import { placeOrder, placeOrderStripe, placeOrderRazorpay, allOrders, userOrders, updateStatus, verifyStripe, verifyRazorpay, trackOrder, quoteOrder } from '../controllers/orderController.js'
import adminAuth from '../middleware/adminAuth.js'
import authUser from '../middleware/auth.js'
import optionalAuth from '../middleware/optionalAuth.js'

const orderRouter = express.Router()

// Admin Features
orderRouter.post('/list', adminAuth, allOrders)
orderRouter.post('/status', adminAuth, updateStatus)

// Checkout: guests and signed-in shoppers
orderRouter.post('/quote', quoteOrder)
orderRouter.post('/place', optionalAuth, placeOrder)
orderRouter.post('/stripe', optionalAuth, placeOrderStripe)
orderRouter.post('/razorpay', optionalAuth, placeOrderRazorpay)

// verify payment (the Razorpay signature is the proof, so no login needed)
orderRouter.post('/verifyStripe', optionalAuth, verifyStripe)
orderRouter.post('/verifyRazorpay', verifyRazorpay)

// User Features
orderRouter.post('/userorders', authUser, userOrders)
orderRouter.post('/track', trackOrder)

export default orderRouter
