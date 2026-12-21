import {Icon as NativeIcon, type IconProps} from "@getpaseo/plugin/client/ui";
import {useFlowTheme} from "./flow-theme";

const touchIcons:Record<number,number>={12:14,14:18,16:20,20:24};
/** The Lucide provider in Paseo sets the stroke width. Only change the glyph's box here. */
export function Icon(props:IconProps) {
  const {touch}=useFlowTheme();
  const size=props.size??16;
  return <NativeIcon {...props} size={touch?touchIcons[size]??size:size}/>;
}
