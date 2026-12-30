import { createAWSHandler } from '../connector/aws-gateway.mjs';
export default { fetch: createAWSHandler('direct') };
