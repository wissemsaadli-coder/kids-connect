import { Schema, model, type InferSchemaType, type Types } from 'mongoose';

/** One parent and one teacher talking about one child. */
const conversationSchema = new Schema(
  {
    student: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    parent: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    lastMessageAt: Date,
    lastBody: { type: String, maxlength: 200 },
    lastSender: { type: Schema.Types.ObjectId, ref: 'User' },
    teacherUnread: { type: Number, default: 0 },
    parentUnread: { type: Number, default: 0 },
  },
  { timestamps: true },
);
conversationSchema.index({ student: 1, teacher: 1, parent: 1 }, { unique: true });
conversationSchema.index({ teacher: 1, lastMessageAt: -1 });
conversationSchema.index({ parent: 1, lastMessageAt: -1 });

export type Conversation = InferSchemaType<typeof conversationSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const ConversationModel = model('Conversation', conversationSchema);

const messageSchema = new Schema(
  {
    conversation: { type: Schema.Types.ObjectId, ref: 'Conversation', required: true },
    sender: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    body: { type: String, required: true, maxlength: 2000 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
messageSchema.index({ conversation: 1, _id: -1 });

export type Message = InferSchemaType<typeof messageSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const MessageModel = model('Message', messageSchema);
