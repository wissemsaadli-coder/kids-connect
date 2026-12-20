import { Schema, model, type InferSchemaType, type Types } from 'mongoose';
import {
  COMMENT_TEXT_MAX,
  HOME_DESCRIPTION_MAX,
  HOME_NAME_MAX,
  POST_STATUSES,
  POST_TEXT_MAX,
  REACTION_TYPES,
  REPORT_REASONS,
} from '@kc/shared';

/** A wall owned by one teacher that groups some of that teacher's classes. */
const homeSchema = new Schema(
  {
    teacher: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    school: { type: Schema.Types.ObjectId, ref: 'School', required: true, index: true },
    name: { type: String, required: true, trim: true, maxlength: HOME_NAME_MAX },
    description: { type: String, maxlength: HOME_DESCRIPTION_MAX },
    classes: { type: [Schema.Types.ObjectId], ref: 'Class', default: [], index: true },
    commentApproval: { type: Boolean, default: false },
    /** Students who may read but not post, react or comment. */
    muted: { type: [Schema.Types.ObjectId], ref: 'User', default: [] },
  },
  { timestamps: true },
);
export type Home = InferSchemaType<typeof homeSchema> & { _id: Types.ObjectId; createdAt: Date };
export const HomeModel = model('Home', homeSchema);

const reactionCounts = Object.fromEntries(
  REACTION_TYPES.map((t) => [t, { type: Number, default: 0, min: 0 }]),
);

const postSchema = new Schema(
  {
    home: { type: Schema.Types.ObjectId, ref: 'Home', required: true },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    text: { type: String, default: '', maxlength: POST_TEXT_MAX },
    media: { type: [Schema.Types.ObjectId], ref: 'HomeMedia', default: [] },
    status: { type: String, enum: POST_STATUSES, required: true },
    rejectReason: { type: String, maxlength: 200 },
    decidedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    pinned: { type: Boolean, default: false },
    reactions: { type: new Schema(reactionCounts, { _id: false }), default: () => ({}) },
    commentCount: { type: Number, default: 0, min: 0 },
  },
  { timestamps: true },
);
postSchema.index({ home: 1, status: 1, _id: -1 });
postSchema.index({ home: 1, pinned: 1, status: 1 });
export type Post = InferSchemaType<typeof postSchema> & { _id: Types.ObjectId; createdAt: Date };
export const PostModel = model('HomePost', postSchema);

const commentSchema = new Schema(
  {
    post: { type: Schema.Types.ObjectId, ref: 'HomePost', required: true },
    home: { type: Schema.Types.ObjectId, ref: 'Home', required: true, index: true },
    author: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    text: { type: String, required: true, maxlength: COMMENT_TEXT_MAX },
    status: { type: String, enum: POST_STATUSES, required: true },
  },
  { timestamps: true },
);
commentSchema.index({ post: 1, _id: 1 });
commentSchema.index({ home: 1, status: 1 });
export type Comment = InferSchemaType<typeof commentSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const CommentModel = model('HomeComment', commentSchema);

const reactionSchema = new Schema({
  post: { type: Schema.Types.ObjectId, ref: 'HomePost', required: true },
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  type: { type: String, enum: REACTION_TYPES, required: true },
});
reactionSchema.index({ post: 1, user: 1 }, { unique: true });
export type Reaction = InferSchemaType<typeof reactionSchema> & { _id: Types.ObjectId };
export const ReactionModel = model('HomeReaction', reactionSchema);

/** An image or short video uploaded for a post. Files stay in private storage. */
const mediaSchema = new Schema(
  {
    home: { type: Schema.Types.ObjectId, ref: 'Home', required: true, index: true },
    uploadedBy: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    /** Set once the file is attached to a post; unattached files are cleaned up. */
    post: { type: Schema.Types.ObjectId, ref: 'HomePost' },
    kind: { type: String, enum: ['image', 'video'], required: true },
    mimeType: { type: String, required: true },
    size: { type: Number, required: true },
    storageKey: { type: String, required: true },
    sha256: { type: String, required: true },
  },
  { timestamps: true },
);
export type HomeMedia = InferSchemaType<typeof mediaSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const HomeMediaModel = model('HomeMedia', mediaSchema);

const reportSchema = new Schema(
  {
    home: { type: Schema.Types.ObjectId, ref: 'Home', required: true, index: true },
    school: { type: Schema.Types.ObjectId, ref: 'School', required: true },
    reporter: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    targetType: { type: String, enum: ['post', 'comment'], required: true },
    target: { type: Schema.Types.ObjectId, required: true },
    reason: { type: String, enum: REPORT_REASONS, required: true },
    note: { type: String, maxlength: 300 },
    status: { type: String, enum: ['open', 'removed', 'dismissed'], default: 'open' },
    resolvedBy: { type: Schema.Types.ObjectId, ref: 'User' },
    resolvedAt: Date,
  },
  { timestamps: true },
);
// One open report per person and target.
reportSchema.index(
  { reporter: 1, target: 1 },
  { unique: true, partialFilterExpression: { status: 'open' } },
);
reportSchema.index({ status: 1, school: 1, createdAt: -1 });
export type Report = InferSchemaType<typeof reportSchema> & {
  _id: Types.ObjectId;
  createdAt: Date;
};
export const ReportModel = model('HomeReport', reportSchema);
