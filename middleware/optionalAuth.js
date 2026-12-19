import jwt from 'jsonwebtoken'

// Like authUser, but lets guests through: signed-in shoppers get req.userId, guests get none.
const optionalAuth = (req, res, next) => {
    const { token } = req.headers
    req.userId = null
    if (token) {
        try {
            const decoded = jwt.verify(token, process.env.JWT_SECRET)
            if (decoded?.id) req.userId = decoded.id
        } catch {
            // expired or bad token: carry on as a guest
        }
    }
    next()
}

export default optionalAuth
