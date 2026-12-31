import {createChangeHandler} from '../connector/aws-approval.mjs';
export default {fetch:createChangeHandler('iam','direct')};
