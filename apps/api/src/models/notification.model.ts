import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import { NOTIFICATION_TYPES, type NotificationParams } from '@kc/shared';

/** Days an in-app notification is kept before MongoDB removes it. */
export const NOTIFICATION_TTL_DAYS = 120;

const notificationSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    type: { type: String, enum: NOTIFICATION_TYPES, required: true },
    params: { type: Schema.Types.Mixed, default: {} },
    /** Path inside the web app, always starting with /app/. */
    link: { type: String, maxlength: 200 },
    readAt: Date,
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
notificationSchema.index({ user: 1, _id: -1 });
notificationSchema.index({ user: 1, readAt: 1 });
notificationSchema.index({ createdAt: 1 }, { expireAfterSeconds: NOTIFICATION_TTL_DAYS * 86_400 });

export type Notification = Omit<InferSchemaType<typeof notificationSchema>, 'params'> & {
  _id: Types.ObjectId;
  params: NotificationParams;
  createdAt: Date;
};
export const NotificationModel = model('Notification', notificationSchema);

/** A message from a teacher to one or more classes (and their parents). */
const announcementSchema = new Schema(
  {
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    school: { type: Schema.Types.ObjectId, ref: 'School' },
    classes: { type: [Schema.Types.ObjectId], ref: 'Class', required: true },
    title: { type: String, required: true, maxlength: 120 },
    body: { type: String, required: true, maxlength: 2000 },
    parents: { type: Boolean, default: true },
    /** From the director to the whole school (classes holds every class at that time). */
    schoolWide: { type: Boolean, default: false },
  },
  { timestamps: true },
);
announcementSchema.index({ classes: 1, _id: -1 });
announcementSchema.index({ school: 1, schoolWide: 1, _id: -1 });
announcementSchema.index({ author: 1, _id: -1 });

export type Announcement = InferSchemaType<typeof announcementSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const AnnouncementModel = model('Announcement', announcementSchema);
