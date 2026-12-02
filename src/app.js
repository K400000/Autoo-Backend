import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import { errorHandler } from './middlewares/errorHandler.js';
import adminRoutes from './modules/admin/admin.routes.js';
import alertRoutes from './modules/alerts/alerts.routes.js';
import authRoutes from './modules/auth/auth.routes.js';
import metaRoutes from './modules/meta/meta.routes.js';
import sosRoutes from './modules/sos/sos.routes.js';
import satelliteRoutes from './modules/satellite/satellite.routes.js';
import usersRoutes from './modules/users/users.routes.js';
import weatherRoutes from './modules/weather/weather.routes.js';

const app = express();
const router = express.Router();

const allowedOrigins = (process.env.CORS_ORIGIN || '')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean);

app.use(helmet());
app.use(cors({
  origin: allowedOrigins,
  credentials: true,
}));
app.use(express.json());
app.use(express.urlencoded({ extended: true }));
app.use(cookieParser());

router.get('/', (req, res) => {
  res.status(200).json({ message: 'AuToo API is running' });
});

app.use('/', router);
app.use('/api/auth', authRoutes);
app.use('/api/users', usersRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/sos', sosRoutes);
app.use('/api/admin', adminRoutes);
app.use('/api/satellite', satelliteRoutes);
app.use('/api/weather', weatherRoutes);
app.use('/api', metaRoutes);

app.use((req, res) => {
  res.status(404).json({ message: 'Route not found' });
});

app.use(errorHandler);

export default app;