/*------------------------------------------------------------------------------------------------
 *  Copyright (c) ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import {
  CancellationToken,
  HandlerResult,
  ParameterStructures,
  RequestHandler,
  RequestType,
} from "vscode-languageclient";
import { Node, NodeMetadata } from "../extension-types";

export interface GetNodeAtPositionParams {
  nodeMetadata: NodeMetadata;
  outputLanguage: string;
  line: number;
  character: number;
}

export interface GetNodeAtPositionResponse {
  node?: Node;
  shouldUpdateAssemblyList: boolean;
}

export namespace GetNodeAtPositionRequest {
  export const type = new RequestType<
    GetNodeAtPositionParams,
    GetNodeAtPositionResponse | null,
    never
  >("ilspy/getNodeAtPosition", ParameterStructures.byName);
  export type HandlerSignature = RequestHandler<
    GetNodeAtPositionParams,
    GetNodeAtPositionResponse | null,
    void
  >;
  export type MiddlewareSignature = (
    token: CancellationToken,
    next: HandlerSignature,
  ) => HandlerResult<GetNodeAtPositionResponse | null, void>;
}
