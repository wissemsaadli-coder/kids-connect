import mongoose from 'mongoose';
import { env } from '../config/env.js';
import { logger } from '../lib/logger.js';

// Reject query fields that are not in the schema. Operator injection is
// blocked earlier: Zod validates every input and the rejectOperators
// middleware refuses keys that start with "$" or contain ".".
mongoose.set('strictQuery', true);

export async function connectDb(uri = env.MONGODB_URI) {
  await mongoose.connect(uri, {
    maxPoolSize: 50,
    minPoolSize: 2,
    serverSelectionTimeoutMS: 10_000,
    autoIndex: true,
  });
  logger.info('connected to MongoDB');
  return mongoose.connection;
}

export async function disconnectDb() {
  await mongoose.disconnect();
}

export function isDbReady() {
  return mongoose.connection.readyState === 1;
}
