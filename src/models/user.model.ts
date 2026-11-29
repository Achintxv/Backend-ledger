import bcrypt from "bcryptjs";
import { Schema, model, type HydratedDocument, type Model } from "mongoose";
import { BCRYPT_ROUNDS } from "../utils/security";

export interface IUser {
  email: string;
  name: string;
  password: string;
  systemUser: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface IUserMethods {
  comparePassword(candidate: string): Promise<boolean>;
}

type IUserModel = Model<IUser, Record<string, never>, IUserMethods>;
export type UserDocument = HydratedDocument<IUser, IUserMethods>;

const userSchema = new Schema<IUser, IUserModel, IUserMethods>(
  {
    email: {
      type: String,
      required: [true, "Email is required"],
      trim: true,
      lowercase: true,
      unique: true,
      match: [/^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/, "Invalid email address"],
    },
    name: { type: String, required: [true, "Name is required"], trim: true },
    password: {
      type: String,
      required: [true, "Password is required"],
      select: false,
    },
    // Can only be set when the document is created (e.g. via a DB shell / seed script).
    systemUser: { type: Boolean, default: false, immutable: true, select: false },
  },
  { timestamps: true },
);

userSchema.pre("save", async function () {
  if (!this.isModified("password")) return;
  this.password = await bcrypt.hash(this.password, BCRYPT_ROUNDS);
});

userSchema.method("comparePassword", function comparePassword(candidate: string): Promise<boolean> {
  return bcrypt.compare(candidate, this.password);
});

export const UserModel = model<IUser, IUserModel>("user", userSchema);
