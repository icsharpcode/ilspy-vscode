/*------------------------------------------------------------------------------------------------
 *  Copyright (c) 2021 ICSharpCode
 *  Licensed under the MIT License. See LICENSE.TXT in the project root for license information.
 *-----------------------------------------------------------------------------------------------*/

import { SymbolReference } from "../extension-types";

export default interface DecompileResponse {
  decompiledCode?: string;
  isError: boolean;
  errorMessage?: string;
  shouldUpdateAssemblyList: boolean;
  symbolReferences?: SymbolReference[];
}
