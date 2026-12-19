import crypto from 'crypto'
import orderModel from "../models/orderModel.js";
import userModel from "../models/userModel.js";
import productModel from "../models/productModel.js";
import DeliveryChargesModel from "../models/deliverychargesModel.js";
import Stripe from 'stripe'
import razorpay from 'razorpay'
import { sendOrderConfirmationEmail, sendOrderStatusEmail, sendPaymentSuccessEmail, sendNewOrderAlert } from '../utils/emailService.js'

const currency = 'inr'

// gateways are created on first use, so a missing key only breaks that gateway, not the whole server
let stripeClient = null
const getStripe = () => (stripeClient ||= new Stripe(process.env.STRIPE_SECRET_KEY))
let razorpayClient = null
const getRazorpay = () => (razorpayClient ||= new razorpay({
    key_id: process.env.RAZORPAY_KEY_ID,
    key_secret: process.env.RAZORPAY_KEY_SECRET,
}))

// Same rule the storefront shows: the delivery-charge row whose threshold covers the cart amount.
export const deliveryFeeFor = async (subtotal) => {
    const rule = await DeliveryChargesModel.findOne({ minAmount: { $gte: subtotal } }).sort({ minAmount: -1 })
    return rule ? rule.deliveryCharge : 0
}

// Rebuild the order from the database: prices, names and images never come from the browser.
// Accepts [{ _id, size, quantity }] (extra fields from older clients are ignored).
const buildOrderItems = async (rawItems) => {
    if (!Array.isArray(rawItems) || !rawItems.length) throw new Error('Your bag is empty')
    const ids = [...new Set(rawItems.map(i => String(i?._id || i?.productId || '')))].filter(id => /^[0-9a-fA-F]{24}$/.test(id))
    const products = await productModel.find({ _id: { $in: ids } }).populate('category').lean()
    const byId = new Map(products.map(p => [String(p._id), p]))

    const items = []
    for (const raw of rawItems) {
        const product = byId.get(String(raw?._id || raw?.productId || ''))
        const quantity = Math.floor(Number(raw?.quantity))
        if (!product || !(quantity > 0)) continue
        const size = String(raw.size ?? '0')
        // older products sell variants: the "size" is the variant index
        const variant = product.variants?.length ? product.variants[Number(size)] : null
        if (product.variants?.length && !variant) continue
        const price = variant ? variant.price : product.price
        items.push({
            _id: String(product._id),
            name: product.name,
            image: product.image?.slice(0, 1) || [],
            category: product.category?.name || '',
            size: variant ? (variant.attributes || []).map(a => a.variantValue).join(' / ') || size : size,
            price,
            quantity: Math.min(quantity, 20),
        })
    }
    if (!items.length) throw new Error('These products are no longer available')
    const subtotal = items.reduce((sum, i) => sum + i.price * i.quantity, 0)
    const deliveryFee = await deliveryFeeFor(subtotal)
    return { items, subtotal, deliveryFee, amount: subtotal + deliveryFee }
}

const cleanAddress = (address = {}) => {
    const pick = k => String(address[k] ?? '').trim().slice(0, 200)
    const a = {
        firstName: pick('firstName'), lastName: pick('lastName'), email: pick('email').toLowerCase(),
        phone: pick('phone').replace(/[^\d+]/g, ''), street: pick('street'), city: pick('city'),
        state: pick('state'), zipcode: pick('zipcode'), country: pick('country') || 'India',
    }
    if (!a.firstName) throw new Error('Please enter your name')
    if (a.phone.replace(/\D/g, '').length < 10) throw new Error('Please enter a valid 10-digit phone number')
    if (!a.street || !a.city) throw new Error('Please enter your full address')
    if (!/^\d{6}$/.test(a.zipcode)) throw new Error('Please enter a valid 6-digit pincode')
    return a
}

const lastTen = phone => String(phone || '').replace(/\D/g, '').slice(-10)

const notifyPlaced = async (order) => {
    sendNewOrderAlert(order).catch(e => console.log('Owner alert email error:', e.message))
    const user = order.userId !== 'guest' ? await userModel.findById(order.userId).catch(() => null) : null
    const email = order.address.email || user?.email
    const name = order.address.firstName || user?.name || 'there'
    if (email) sendOrderConfirmationEmail(email, name, order).catch(e => console.log('Email error:', e.message))
}

const clearCart = (userId) => userId && userId !== 'guest'
    ? userModel.findByIdAndUpdate(userId, { cartData: {} }).catch(() => {})
    : null

// Cash on delivery: works for signed-in shoppers and guests
const placeOrder = async (req, res) => {
    try {
        const userId = req.userId || 'guest'
        const address = cleanAddress(req.body.address)
        const { items, subtotal, deliveryFee, amount } = await buildOrderItems(req.body.items)

        const newOrder = await orderModel.create({
            userId, items, address, amount, subtotal, deliveryFee,
            paymentMethod: "COD", payment: false, date: Date.now()
        })
        await clearCart(userId)
        notifyPlaced(newOrder)

        res.json({ success: true, message: "Order Placed", orderId: newOrder._id, amount })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// Placing orders using Stripe Method
const placeOrderStripe = async (req, res) => {
    try {
        const userId = req.userId || 'guest'
        const address = cleanAddress(req.body.address)
        const { items, subtotal, deliveryFee, amount } = await buildOrderItems(req.body.items)
        const { origin } = req.headers;

        const newOrder = await orderModel.create({
            userId, items, address, amount, subtotal, deliveryFee,
            paymentMethod: "Stripe", payment: false, date: Date.now()
        })

        const line_items = items.map((item) => ({
            price_data: { currency, product_data: { name: item.name }, unit_amount: Math.round(item.price * 100) },
            quantity: item.quantity
        }))
        if (deliveryFee) line_items.push({
            price_data: { currency, product_data: { name: 'Delivery Charges' }, unit_amount: Math.round(deliveryFee * 100) },
            quantity: 1
        })

        const session = await getStripe().checkout.sessions.create({
            success_url: `${origin}/verify?success=true&orderId=${newOrder._id}`,
            cancel_url: `${origin}/verify?success=false&orderId=${newOrder._id}`,
            line_items,
            mode: 'payment',
        })

        res.json({ success: true, session_url: session.url });
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// Verify Stripe
const verifyStripe = async (req, res) => {
    const { orderId, success } = req.body
    try {
        // only ever touches an unpaid Stripe order
        const filter = { _id: orderId, paymentMethod: 'Stripe', payment: false }
        if (success === "true") {
            const order = await orderModel.findOneAndUpdate(filter, { payment: true }, { new: true })
            if (order) { await clearCart(order.userId); notifyPlaced(order) }
            res.json({ success: true });
        } else {
            await orderModel.findOneAndDelete(filter)
            res.json({ success: false })
        }
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// Razorpay step 1: save the order as unpaid and open a Razorpay order for the server-computed total
const placeOrderRazorpay = async (req, res) => {
    try {
        const userId = req.userId || 'guest'
        const address = cleanAddress(req.body.address)
        const { items, subtotal, deliveryFee, amount } = await buildOrderItems(req.body.items)

        const newOrder = await orderModel.create({
            userId, items, address, amount, subtotal, deliveryFee,
            paymentMethod: "Razorpay", payment: false, date: Date.now()
        })

        const order = await getRazorpay().orders.create({
            amount: Math.round(amount * 100), // paise, must be a whole number
            currency: currency.toUpperCase(),
            receipt: newOrder._id.toString()
        })
        res.json({ success: true, order, orderId: newOrder._id })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error?.error?.description || error.message || 'Could not start payment' })
    }
}

// Razorpay step 2: the signature proves the payment, so no login is needed here
const verifyRazorpay = async (req, res) => {
    try {
        const { razorpay_order_id, razorpay_payment_id, razorpay_signature } = req.body
        if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature) {
            return res.json({ success: false, message: 'Missing payment fields' })
        }

        const expectedSignature = crypto
            .createHmac('sha256', process.env.RAZORPAY_KEY_SECRET)
            .update(razorpay_order_id + '|' + razorpay_payment_id)
            .digest('hex')
        if (expectedSignature !== razorpay_signature) {
            return res.json({ success: false, message: 'Payment verification failed' })
        }

        const orderInfo = await getRazorpay().orders.fetch(razorpay_order_id)
        const order = await orderModel.findByIdAndUpdate(orderInfo.receipt, { payment: true }, { new: true })
        if (order) {
            await clearCart(order.userId)
            notifyPlaced(order)
            const email = order.address?.email
            if (email) sendPaymentSuccessEmail(email, order.address.firstName || 'there', order).catch(e => console.log('Email error:', e.message))
        }
        res.json({ success: true, message: 'Payment Successful', orderId: order?._id })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// All Orders data for Admin Panel (newest first)
const allOrders = async (req, res) => {
    try {
        const orders = await orderModel.find({}).sort({ date: -1 })
        res.json({ success: true, orders })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// User Order Data For Frontend: their own orders plus guest orders placed with their email
const userOrders = async (req, res) => {
    try {
        const userId = req.userId || req.body.userId
        const user = await userModel.findById(userId).select('email').lean()
        const query = user?.email
            ? { $or: [{ userId }, { userId: 'guest', 'address.email': user.email.toLowerCase() }] }
            : { userId }
        const orders = await orderModel.find(query).sort({ date: -1 })
        res.json({ success: true, orders })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

// Guest order tracking: order id + the phone number used at checkout
const trackOrder = async (req, res) => {
    try {
        const { orderId, phone } = req.body
        if (!/^[0-9a-fA-F]{24}$/.test(String(orderId || ''))) return res.json({ success: false, message: 'Order not found' })
        const order = await orderModel.findById(orderId).lean()
        if (!order || lastTen(order.address?.phone) !== lastTen(phone)) {
            return res.json({ success: false, message: 'Order not found' })
        }
        res.json({ success: true, order })
    } catch (error) {
        res.json({ success: false, message: error.message })
    }
}

// Delivery fee preview for the cart / checkout (no login needed)
const quoteOrder = async (req, res) => {
    try {
        const { items, subtotal, deliveryFee, amount } = await buildOrderItems(req.body.items)
        res.json({ success: true, items, subtotal, deliveryFee, amount })
    } catch (error) {
        res.json({ success: false, message: error.message })
    }
}

// update order status from Admin Panel
const updateStatus = async (req, res) => {
    try {
        const { orderId, status, payment } = req.body
        const update = {}
        if (status) update.status = status
        if (typeof payment === 'boolean') update.payment = payment // e.g. COD cash collected
        const order = await orderModel.findByIdAndUpdate(orderId, update, { new: true })
        if (order && status) {
            const user = order.userId !== 'guest' ? await userModel.findById(order.userId).catch(() => null) : null
            const email = order.address?.email || user?.email
            if (email) sendOrderStatusEmail(email, order.address?.firstName || user?.name || 'there', order).catch(e => console.log('Email error:', e.message))
        }
        res.json({ success: true, message: 'Order Updated' })
    } catch (error) {
        console.log(error)
        res.json({ success: false, message: error.message })
    }
}

export { verifyRazorpay, verifyStripe, placeOrder, placeOrderStripe, placeOrderRazorpay, allOrders, userOrders, updateStatus, trackOrder, quoteOrder }
